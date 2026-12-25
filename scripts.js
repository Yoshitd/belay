// The programs Belay starts besides Claude Code and git. None of them is a file: each travels as an argument, so nothing on disk can change
// one. They keep to what macOS ships: sh (bash 3.2), perl, openssl (LibreSSL), BSD ps, tail, head, base64, find.
//
// One run folder, and who writes what in it:
//   page        run.json (signed), base.txt, stop, refused.txt, outcome.json, approvals/ID.answer (signed)
//   KEEPER      lock/ pid exit events.ndjson stderr.txt
//   HOOK        approvals/ID.request, renamed to ID.taken (answer used) or ID.closed (not used)

/** Perl that finds and ends every process of one run. `mark` is in the environment of all of them; parents and groups are followed as well. */
const TREE = String.raw`
  my %mine; my $mark = ""; $ENV{LC_ALL} = "C";
  sub table { my %t; open(my $p, "-|", "/bin/ps", "-ax", "-ww", "-o", "pid=,ppid=,pgid=,lstart=,command=") or return \%t;
    while (<$p>) { $t{$1} = { up => $2, group => $3, born => $4, what => $5 } if /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/; } close $p; return \%t; }
  sub marked { my %m; open(my $p, "-|", "/bin/ps", $^O eq "darwin" ? "-axEww" : "axeww", "-o", "pid=,command=") or return \%m;
    while (<$p>) { $m{$1} = 1 if /^\s*(\d+)\s.*\sBELAY_RUN=\Q$mark\E(?:\s|$)/; } close $p; return \%m; }
  sub same { my ($t, $pid) = @_; return $t->{$pid} && $mine{$pid} && $t->{$pid}{born} eq $mine{$pid}; }
  sub look { my ($deep) = @_; my $t = table(); my $m = $deep ? marked() : {}; my $more = 1;
    while ($more) { $more = 0; for my $pid (keys %$t) { next if $pid == $$ || same($t, $pid); my $p = $t->{$pid};
      my $group = exists $mine{$p->{group}} && (!$t->{$p->{group}} || same($t, $p->{group}));
      if ($m->{$pid} || same($t, $p->{up}) || $group) { $mine{$pid} = $p->{born}; $more = 1; } } }
    return ($t, grep { same($t, $_) } keys %mine); }
  sub sweep { my ($copy) = @_; my $from = time; my ($t, @on);
    while (1) { ($t, @on) = look(1); last if !@on || time - $from > 6; kill(time - $from >= 3 ? "KILL" : "TERM", @on); select(undef, undef, undef, 0.3); }
    my %left = map { $_ => 1 } @on;
    if ($copy ne "") { my ($pid, %cwd);
      if (-d "/proc/self") { for (glob "/proc/[0-9]*") { my $c = readlink "$_/cwd"; m{(\d+)$} and defined $c and $cwd{$1} = $c; } }
      elsif (open(my $p, "-|", "/usr/sbin/lsof", "-a", "-u", $<, "-d", "cwd", "-Fpn")) { while (<$p>) { chomp; if (/^p(\d+)/) { $pid = $1; } elsif (/^n(.*)/) { $cwd{$pid} = $1; } } }
      for (keys %cwd) { $left{$_} = 1 if $_ != $$ && $t->{$_} && ($cwd{$_} eq $copy || index($cwd{$_}, "$copy/") == 0); } }
    return join(", ", map { my ($w) = $t->{$_}{what} =~ m{^(\S+)}; $w =~ s{.*/}{}; $w =~ s/[^\w.-]//g; "$w ($_)" } sort { $a <=> $b } keys %left); }
`;

/**
 * KEEPER ID RUN FOLDER COPY CLAUDE ARG...   with the prompt on standard input. COPY is the agent's own copy, or empty.
 * Starts one agent in its own session, so it goes on when Belay's window closes. RUN/lock can be made only once, so a run starts only once.
 * The keeper is the agent's parent. When the agent ends or RUN/stop appears, it ends everything the agent started and writes down what is left.
 * Ends with 3 when the run has started before, and with 4 when this Mac has no room for another program right now.
 */
export const KEEPER = String.raw`mkdir "$2/lock" 2>/dev/null || exit 3
exec /usr/bin/perl -MPOSIX=setsid,:sys_wait_h -e '
  my ($id, $run, $folder, $copy, @cmd) = @ARGV; binmode STDIN; my $prompt = do { local $/; <STDIN> };
  ${TREE}
  sub put { my ($name, $text) = @_; open(my $f, ">", "$run/$name.tmp") or return; print $f $text; close $f; rename "$run/$name.tmp", "$run/$name"; }
  sub over { my ($code, $signal, $asked, $left) = @_; put("exit", sprintf(q({"code":%d,"signal":%d,"asked":%s,"at":%d,"left":"%s"}), $code, $signal, $asked ? "true" : "false", time, $left)); exit 0; }
  my $first = fork; if (!defined $first) { rmdir "$run/lock"; exit 4; } exit 0 if $first;
  setsid(); $SIG{HUP} = "IGNORE"; $SIG{PIPE} = "IGNORE"; chdir "/";
  open STDIN, "<", "/dev/null"; open STDOUT, ">", "/dev/null"; open STDERR, ">>", "$run/stderr.txt";
  over(0, 0, 1, "") if -e "$run/stop";
  open(my $in, "+>", undef) or over(71, 0, 0, ""); binmode $in; $prompt = "" if !defined $prompt; print $in $prompt; $in->flush() if $in->can("flush"); seek $in, 0, 0;
  my $agent = fork;
  if (!defined $agent) { print STDERR "This Mac could not start another program.\n"; over(71, 0, 0, ""); }
  if (!$agent) {
    setpgrp(0, 0); $SIG{HUP} = "DEFAULT"; $SIG{PIPE} = "DEFAULT"; delete $ENV{LC_ALL};
    delete @ENV{grep { /^(?:ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE\z)/ } keys %ENV};
    my $me = getpwuid($<); $ENV{USER} = $ENV{LOGNAME} = $me if defined $me; $ENV{BELAY_RUN} = $id;
    chdir $folder or do { print STDERR "The folder $folder could not be opened.\n"; POSIX::_exit(126); };
    open STDIN, "<&", $in or POSIX::_exit(126); open STDOUT, ">>", "$run/events.ndjson" or POSIX::_exit(126);
    exec { $cmd[0] } @cmd; print STDERR "$cmd[0] could not be started.\n"; POSIX::_exit(127);
  }
  close $in; put("pid", "$$ $agent " . time . "\n");
  $mark = $id; my ($asked, $sent, $turn) = (0, 0, 0); { my $t = table(); $mine{$agent} = $t->{$agent}{born} if $t->{$agent}; }
  while (1) {
    if (waitpid($agent, WNOHANG) == $agent) { my $s = $?; over($s >> 8, $s & 127, $asked, sweep($copy)); }
    look(0) if $turn++ % 10 == 0;
    $asked ||= time if -e "$run/stop";
    if ($asked) {
      my $waited = time - $asked;
      if ($sent < 1) { $sent = 1; kill "INT", $agent; }
      elsif ($sent < 2 && $waited >= 8) { $sent = 2; kill "TERM", $agent; }
      elsif ($sent < 3 && $waited >= 16) { $sent = 3; kill "KILL", $agent; }
    }
    select(undef, undef, undef, 0.3);
  }
' "$@"`;

/** END_ALONE ID AGENT COPY   Ends an agent whose keeper is gone, with all it started, only if that process still is this agent. Prints what is left. */
export const END_ALONE = String.raw`exec /usr/bin/perl -e '
  my ($id, $agent, $copy) = @ARGV; ${TREE}
  $mark = $id; my $t = table(); if ($t->{$agent} && index($t->{$agent}{what}, $id) >= 0) { $mine{$agent} = $t->{$agent}{born}; } print sweep($copy);
' "$@"`;

/**
 * HOOK ID RUN KEY SECONDS   Claude Code runs this before a call that needs approval, with the call on standard input.
 * It files the request under a name nobody can guess and waits. It accepts only an answer signed for this run, this request byte for byte and
 * this name; anything else is as good as no answer. What it checks with is in its own memory: the key, the request and the answer are passed
 * to openssl through pipes, never through files. Whatever goes wrong, the call is refused.
 */
export const HOOK = String.raw`PATH=/usr/bin:/bin; export PATH; umask 077
id=$1 dir=$2/approvals key=$3 limit=$4
refuse() { printf '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"%s"}}}\n' "$1"; exit 0; }
name=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')-$$; ask=$dir/$name
request=$(base64 | tr -d '\n')
hash=$(printf '%s' "$request" | openssl dgst -sha256 2>/dev/null); hash=${"${hash##* }"}
[ -n "$request" ] && [ ${"${#hash}"} -eq 64 ] && [ ${"${#name}"} -gt 33 ] || refuse 'Belay could not read the question, so the answer is no.'
trap 'mv -f "$ask.request" "$ask.closed" 2>/dev/null; exit 1' HUP INT TERM
{ mkdir -p "$dir" && printf '%s' "$request" > "$ask.tmp" && mv "$ask.tmp" "$ask.request"; } 2>/dev/null || refuse 'Belay could not pass the question on, so the answer is no.'
signed() {
  said=$(printf '%s\n' "$key" | { exec 3<&0; printf '%s' "$sig" | openssl base64 -d -A | { exec 4<&0
    printf '%s\n%s\n%s\n%s\n%s' belay-answer-1 "$id" "$name" "$hash" "$answer" | openssl dgst -sha256 -verify /dev/fd/3 -signature /dev/fd/4; }; } 2>/dev/null)
  [ "$said" = 'Verified OK' ]
}
tried= end=$(( $(date +%s) + limit ))
while :; do
  if [ -s "$ask.answer" ]; then
    sig= answer=; { IFS= read -r sig; IFS= read -r answer; } < "$ask.answer" 2>/dev/null
    if [ "$sig $answer" != "$tried" ]; then
      tried="$sig $answer"
      if signed; then mv -f "$ask.request" "$ask.taken" 2>/dev/null; printf '%s\n' "$answer"; exit 0; fi
    fi
  fi
  if [ "$(date +%s)" -ge "$end" ]; then mv -f "$ask.request" "$ask.closed" 2>/dev/null; refuse 'Nobody answered. Do not try it another way. Say what you need and stop.'; fi
  sleep 1
done`;

/**
 * LOOK RUNS WAIT [ID FROM MOST]...
 * After WAIT seconds, prints for each run what its folder says, one fact a line and all in ASCII, and the new output from byte FROM
 * as base64 so that no character can be cut in two. "alive" is read before "exit" and "exit" before the output, so a run that reads as
 * ended has no output left to come.
 */
export const LOOK = String.raw`runs=$1; [ "$2" = 0 ] || sleep "$2"; shift 2
holds() { case "$(ps -ww -o command= -p "$1" 2>/dev/null)" in *"$2"*) return 0;; esac; return 1; }
while [ $# -gt 2 ]; do
  id=$1 from=$2 most=$3 d=$runs/$1; shift 3
  echo "run $id"
  [ -d "$d/lock" ] && echo lock
  if [ -f "$d/pid" ]; then
    read -r keeper agent since < "$d/pid"; echo "pid $keeper $agent $since"
    if holds "$keeper" "$id"; then echo alive; elif holds "$agent" "$id"; then echo alone; fi
  fi
  [ -f "$d/stop" ] && echo stop
  [ -f "$d/exit" ] && echo "exit $(cat "$d/exit")"
  for f in "$d"/approvals/*; do
    n=${"${f##*/}"}; ask=${"${n%.*}"}
    case $n in
      *.request) if holds "${"${ask##*-}"}" "$id"; then echo "ask $ask open"; else echo "ask $ask closed"; fi;;
      *.taken) echo "ask $ask taken";; *.closed) echo "ask $ask closed";;
    esac
  done
  [ -f "$d/events.ndjson" ] && echo "out $(tail -c "+$((from + 1))" "$d/events.ndjson" 2>/dev/null | head -c "$most" | base64 | tr -d '\n')"
done
echo end`;

/**
 * FILES PATH...   The SHA-256 of every file under the paths, links followed. "odd" is something that is neither a file nor a folder, such as a link to
 * nothing. "trouble" means that something could not be read, so the list is not whole.
 */
export const FILES = String.raw`for p do
  [ -e "$p" ] || [ -L "$p" ] || continue
  find -L "$p" -path '*/.claude/worktrees' -prune -o -type d -o -type f -exec shasum -a 256 {} + -o -exec echo odd {} \; 2>/dev/null || echo trouble
done; echo end`;

/** Prints the PATH of the person's own shell, so agents find the same node, python and so on. */
export const SHELL_PATH = `printf '\\nBELAY_PATH=%s\\n' "$PATH"`;
/** JavaScript for Automation: runs one line in a new Terminal window. */
export const IN_TERMINAL = "function run(a){var t=Application('Terminal');t.activate();t.doScript(a[0]);return ''}";
/** AppleScript, a line each: the Mac's own window for choosing a folder. */
export const PICK_FOLDER = ['try', 'activate', 'end try', 'POSIX path of (choose folder with prompt "Choose the folder the agent works in")'];
