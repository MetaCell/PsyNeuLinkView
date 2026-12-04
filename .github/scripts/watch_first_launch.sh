#!/bin/bash
# Diagnostics for the startup freeze on GitHub's macOS runners: on the app's first launch the main
# process stops answering for 13-41 s, for as long as the freshly installed Python's first run
# takes. This records what the main process is doing during that time:
#   sample-<s>.txt   native stacks of every thread, about every 3 s for 90 s (<s> = seconds since launch)
#   top-<s>.txt      the busiest processes at the same moments
#   security.log     macOS code-checking services' log for the same time
#   system.txt       system extensions and security agents on this runner
#   done             written last
#
#   watch_first_launch.sh <output folder>      (run in the background before the tests)
OUT=$1
APP_EXE="/Applications/PsyNeuLink Viewer.app/Contents/MacOS/PsyNeuLink Viewer"
mkdir -p "$OUT"
{
    systemextensionsctl list
    echo; ps -axo pid,user,comm | grep -iE "endpoint|security|xprotect|syspolicy|amfi|falcon|sentinel|defender" | grep -v grep
} > "$OUT/system.txt" 2>&1

# Wait up to 15 min for the app's main process (its helpers run from Contents/Frameworks).
pid=""
for _ in $(seq 1 1800); do
    # Command lines that start with the app's path (not this awk, which has it as an argument).
    pid=$(ps -axo pid=,args= | awk -v exe="$APP_EXE" '{ p = $1; sub(/^ *[0-9]+ /, "") } index($0, exe) == 1 { print p; exit }')
    [[ -n "$pid" ]] && break
    sleep 0.5
done
if [[ -z "$pid" ]]; then
    echo "the app never started" > "$OUT/done"
    exit 0
fi
launched=$(date +%s)
start_time=$(date -r "$launched" '+%Y-%m-%d %H:%M:%S')
echo "main process $pid, launched $start_time" > "$OUT/launch.txt"

while (( $(date +%s) - launched < 90 )) && kill -0 "$pid" 2>/dev/null; do
    s=$(( $(date +%s) - launched ))
    ps -Aro pid,pcpu,state,comm | head -15 > "$OUT/top-$s.txt"
    sudo sample "$pid" 1 -mayDie -file "$OUT/sample-$s.txt" > /dev/null 2>&1
    sleep 1.5
done

end_time=$(date -r $(( launched + 100 )) '+%Y-%m-%d %H:%M:%S')
sudo log show --start "$start_time" --end "$end_time" --style compact --predicate \
    'process IN {"syspolicyd", "amfid", "XprotectService", "XProtect", "trustd", "endpointsecurityd"}' \
    > "$OUT/security.log" 2>&1
echo "finished" > "$OUT/done"
