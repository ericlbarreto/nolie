// A tiny test helper (no framework): CHECK macros and a report at the end.
#pragma once
#include <math.h>
#include <stdio.h>

static int g_failures = 0;
static int g_checks = 0;

#define CHECK(cond)                                                          \
  do {                                                                       \
    g_checks++;                                                              \
    if (!(cond)) {                                                           \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);                 \
    }                                                                        \
  } while (0)

#define CHECK_EQ(a, b)                                                       \
  do {                                                                       \
    g_checks++;                                                              \
    if (!((a) == (b))) {                                                     \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s == %s\n", __FILE__, __LINE__, #a, #b);          \
    }                                                                        \
  } while (0)

#define CHECK_NEAR(a, b, eps)                                                \
  do {                                                                       \
    g_checks++;                                                              \
    if (fabs((double)(a) - (double)(b)) > (eps)) {                           \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s ~ %s\n", __FILE__, __LINE__, #a, #b);           \
    }                                                                        \
  } while (0)

static int report(const char* name) {
  printf("%s: %d checks, %d failed\n", name, g_checks, g_failures);
  return g_failures == 0 ? 0 : 1;
}
