#include <limits.h>
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// libproc works under macOS profiles which restrict setuid executables such as ps.
int main(int argc, char **argv) {
    if (argc != 3) return 2;
    char *end;
    long value = strtol(argv[2], &end, 10);
    if (*end || value <= 0 || value > INT_MAX) return 2;
    int pid = (int)value;
    if (strcmp(argv[1], "path") == 0) {
        char file[PROC_PIDPATHINFO_MAXSIZE];
        if (proc_pidpath(pid, file, sizeof(file)) <= 0) return 1;
        puts(file);
    } else if (strcmp(argv[1], "start") == 0) {
        struct proc_bsdinfo info;
        if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info)) return 1;
        printf("%llu.%06llu\n", (unsigned long long)info.pbi_start_tvsec,
               (unsigned long long)info.pbi_start_tvusec);
    } else return 2;
    return 0;
}
