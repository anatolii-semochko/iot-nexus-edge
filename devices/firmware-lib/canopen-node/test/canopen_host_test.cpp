// The CANopen layer (src/canopen.cpp) on the host, without the board: the
// frames it sends for the bus's requests, as CiA 301 and the device emulator's
// node (nexus-edge internal/transport/canopen server.go) answer them.
//   test/run.sh (from the library directory)
#include <cassert>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "canopen.h"

struct Frame {
  uint32_t id;
  std::vector<uint8_t> data;
};
static std::vector<Frame> sent;
static void send(uint32_t id, const uint8_t *d, uint8_t len) { sent.push_back({id, std::vector<uint8_t>(d, d + len)}); }

static uint16_t power[2] = {1000, 2500};
static float target = 0;
static uint8_t ro = 7;
static uint16_t hb = 100;
static char text[32];
static bool refuse(const CoObject *, const uint8_t *b) { return b[0] == 0xFF; }  // only 0xFF taken
static CoObject objects[] = {
    {0x1017, 0, 2, CO_RW, &hb, nullptr},
    {0x2100, 1, 4, CO_RW, &target, nullptr},
    {0x2101, 1, 2, CO_RO, &power[0], nullptr},
    {0x2101, 2, 2, CO_RO, &power[1], nullptr},
    {0x2108, 0, 1, CO_RW, &ro, refuse},
    {0x2011, 0, 32, CO_RW, text, nullptr},
};
static const CoMap map1[] = {{0x2101, 1}, {0x2101, 2}};
static CoTPDO tpdos[] = {{0x18A, 50, 2, map1, 0}};

static void rx(uint32_t id, std::vector<uint8_t> d) { coReceive(id, d.data(), (uint8_t)d.size()); }

int main() {
  coInit(10, objects, 6, tpdos, 1, &hb, send);
  // the boot-up message, pre-operational
  assert(sent.size() == 1 && sent[0].id == 0x70A && sent[0].data[0] == 0x00);
  assert(coState() == CO_PRE_OPERATIONAL);

  // no PDO before Operational; the heartbeat carries the state
  sent.clear();
  coProcess(1000);
  assert(sent.size() == 1 && sent[0].id == 0x70A && sent[0].data[0] == 0x7F);

  // NMT start (to all), then the TPDO: 1000, 2500 little endian
  rx(0x000, {0x01, 0x00});
  assert(coState() == CO_OPERATIONAL);
  sent.clear();
  coProcess(1100);
  bool tpdo = false;
  for (auto &f : sent)
    if (f.id == 0x18A) tpdo = f.data == std::vector<uint8_t>{0xE8, 0x03, 0xC4, 0x09};
  assert(tpdo);

  // SDO upload of a 2-byte object: 0x4B, index, sub, the value
  sent.clear();
  rx(0x60A, {0x40, 0x01, 0x21, 0x02, 0, 0, 0, 0});
  assert(sent.size() == 1 && sent[0].id == 0x58A && sent[0].data[0] == 0x4B && sent[0].data[4] == 0xC4);

  // SDO download of a REAL32: 0x23, then the confirmation 0x60; the variable set
  float w = 12.5f;
  uint8_t b[4];
  memcpy(b, &w, 4);
  sent.clear();
  rx(0x60A, {0x23, 0x00, 0x21, 0x01, b[0], b[1], b[2], b[3]});
  assert(sent[0].data[0] == 0x60 && target == 12.5f);

  auto abortOf = [](const Frame &f) { return (uint32_t)f.data[4] | f.data[5] << 8 | f.data[6] << 16 | (uint32_t)f.data[7] << 24; };
  // aborts: a read-only object, an unknown one, a wrong length, a refused value
  sent.clear();
  rx(0x60A, {0x2B, 0x01, 0x21, 0x01, 1, 0, 0, 0});
  assert(sent[0].data[0] == 0x80 && abortOf(sent[0]) == 0x06010002);
  sent.clear();
  rx(0x60A, {0x40, 0x99, 0x20, 0x00, 0, 0, 0, 0});
  assert(abortOf(sent[0]) == 0x06020000);
  sent.clear();
  rx(0x60A, {0x2B, 0x00, 0x21, 0x01, 1, 0, 0, 0});
  assert(abortOf(sent[0]) == 0x06070010);
  sent.clear();
  rx(0x60A, {0x2F, 0x08, 0x21, 0x00, 1, 0, 0, 0});
  assert(abortOf(sent[0]) == 0x06090030 && ro == 7);

  // another node's SDO - not ours; a stopped node answers no SDO and sends no PDO
  sent.clear();
  rx(0x60B, {0x40, 0x01, 0x21, 0x01, 0, 0, 0, 0});
  assert(sent.empty());
  rx(0x000, {0x02, 10});
  rx(0x60A, {0x40, 0x01, 0x21, 0x01, 0, 0, 0, 0});
  coProcess(5000);
  for (auto &f : sent) assert(f.id == 0x70A && f.data[0] == 0x04);
  // reset communication: the boot-up again, pre-operational
  sent.clear();
  rx(0x000, {0x82, 10});
  assert(sent.size() == 1 && sent[0].data[0] == 0x00 && coState() == CO_PRE_OPERATIONAL);

  // a VISIBLE_STRING, segmented: "Hello, display!" (15 bytes) - the initiate with the size, three segments
  rx(0x000, {0x01, 0x00});
  sent.clear();
  rx(0x60A, {0x21, 0x11, 0x20, 0x00, 15, 0, 0, 0});
  assert(sent.back().data[0] == 0x60);
  const char *msg = "Hello, display!";
  rx(0x60A, {0x00, 'H', 'e', 'l', 'l', 'o', ',', ' '});
  assert(sent.back().data[0] == 0x20);
  rx(0x60A, {0x10, 'd', 'i', 's', 'p', 'l', 'a', 'y'});
  assert(sent.back().data[0] == 0x30);
  rx(0x60A, {(uint8_t)(0x00 | (6 << 1) | 1), '!', 0, 0, 0, 0, 0, 0});
  assert(sent.back().data[0] == 0x20 && std::strcmp(text, msg) == 0);
  // read back: the size (32), then segments until the last
  sent.clear();
  rx(0x60A, {0x40, 0x11, 0x20, 0x00, 0, 0, 0, 0});
  assert(sent.back().data[0] == 0x41 && sent.back().data[4] == 32);
  std::string got;
  bool toggle = false;
  for (int i = 0; i < 10; i++) {
    rx(0x60A, {(uint8_t)(0x60 | (toggle ? 0x10 : 0)), 0, 0, 0, 0, 0, 0, 0});
    const Frame &f = sent.back();
    int n = 7 - ((f.data[0] >> 1) & 7);
    got.append((const char *)&f.data[1], n);
    if (f.data[0] & 1) break;
    toggle = !toggle;
  }
  assert(got.size() == 32 && std::strcmp(got.c_str(), msg) == 0);
  // a wrong toggle aborts the transfer
  rx(0x60A, {0x21, 0x11, 0x20, 0x00, 3, 0, 0, 0});
  sent.clear();
  rx(0x60A, {0x10 | (4 << 1) | 1, 'a', 'b', 'c', 0, 0, 0, 0});
  assert(abortOf(sent[0]) == 0x05030000);

  // a TPDO on the node's own event: not on the timer, once per request, none while not Operational
  static uint32_t sample = 7;
  static CoObject one[] = {{0x2008, 0, 4, CO_RO, &sample, nullptr}};
  static const CoMap sampleMap[] = {{0x2008, 0}};
  static CoTPDO onEvent[] = {{0x38A, 100, 1, sampleMap, 0, true}};
  static uint16_t noHeartbeat = 0;
  coInit(10, one, 1, onEvent, 1, &noHeartbeat, send);
  sent.clear();
  coSendTpdo(0);
  rx(0x000, {0x01, 10});
  coProcess(10000);
  assert(sent.empty());
  coSendTpdo(0);
  coProcess(10001);
  coProcess(20000);
  assert(sent.size() == 1 && sent[0].id == 0x38A && sent[0].data[0] == 7);

  std::puts("canopen host test: ok");
  return 0;
}
