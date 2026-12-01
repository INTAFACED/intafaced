// A preload that moves the wall clock by a fixed number of seconds, built into the library (clock-ahead.sh compiles
// it with -DSHIFT_SECONDS=...), so a process started with an empty environment (svc-matching's tests start their
// binary with env_clear) reads the same shifted clock as its parent once the library is in /etc/ld.so.preload.
// Only the wall clock moves: CLOCK_MONOTONIC and CLOCK_BOOTTIME stay real, so timers and timeouts run at their real
// pace. It keeps no state, so a signal handler reads the same shifted time as the rest of the process (libfaketime
// hands a handler the real time: svc-matching's SIGTERM drain tests failed under it, run 46571807379).
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stddef.h>
#include <sys/time.h>
#include <time.h>

#ifndef SHIFT_SECONDS
#error "build with -DSHIFT_SECONDS=<seconds>"
#endif

static int (*real_clock_gettime)(clockid_t, struct timespec *);
static int (*real_gettimeofday)(struct timeval *, void *);

static int shifted(clockid_t id) {
  return id == CLOCK_REALTIME || id == CLOCK_REALTIME_COARSE || id == CLOCK_TAI;
}

int clock_gettime(clockid_t id, struct timespec *ts) {
  if (!real_clock_gettime) real_clock_gettime = dlsym(RTLD_NEXT, "clock_gettime");
  int r = real_clock_gettime(id, ts);
  if (r == 0 && ts && shifted(id)) ts->tv_sec += SHIFT_SECONDS;
  return r;
}

int gettimeofday(struct timeval *tv, void *tz) {
  if (!real_gettimeofday) real_gettimeofday = dlsym(RTLD_NEXT, "gettimeofday");
  int r = real_gettimeofday(tv, tz);
  if (r == 0 && tv) tv->tv_sec += SHIFT_SECONDS;
  return r;
}

time_t time(time_t *t) {
  struct timespec ts;
  clock_gettime(CLOCK_REALTIME, &ts);
  if (t) *t = ts.tv_sec;
  return ts.tv_sec;
}

int timespec_get(struct timespec *ts, int base) {
  if (base != TIME_UTC || clock_gettime(CLOCK_REALTIME, ts) != 0) return 0;
  return base;
}
