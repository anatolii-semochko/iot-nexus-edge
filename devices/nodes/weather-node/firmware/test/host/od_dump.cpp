// Prints the firmware's object dictionary and TPDOs (src/od.cpp) - the board's
// CAN send stubbed - for the library's od_check.py to compare with node.yaml.
#include <cstdio>

#include "canopen.h"
#include "od.h"

void canBusSend(uint32_t, const uint8_t *, uint8_t) {}

int main() {
  uint16_t n;
  const CoObject *o = odObjects(&n);
  for (uint16_t i = 0; i < n; i++)
    std::printf("obj %04X %u %u %s\n", o[i].index, o[i].sub, o[i].size, o[i].access == CO_RW ? "rw" : "ro");
  uint8_t t;
  const CoTPDO *p = odTPDOs(&t);
  for (uint8_t i = 0; i < t; i++) {
    std::printf("tpdo %u %u", i + 1, p[i].eventMs);
    for (uint8_t m = 0; m < p[i].count; m++) std::printf(" %04X:%u", p[i].map[m].index, p[i].map[m].sub);
    std::printf("\n");
  }
  return 0;
}
