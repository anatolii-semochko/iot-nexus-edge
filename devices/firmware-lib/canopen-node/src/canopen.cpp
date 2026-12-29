// A compact CANopen node - see canopen.h.
#include "canopen.h"

#include <string.h>

// COB-IDs of the pre-defined connection set.
static const uint32_t COB_NMT = 0x000, COB_SDO_RX = 0x600, COB_SDO_TX = 0x580, COB_HEARTBEAT = 0x700;
// SDO command specifiers (the request's top three bits) and abort codes (CiA 301).
static const uint8_t CCS_DOWNLOAD = 1, CCS_UPLOAD = 2, SCS_DOWNLOAD = 3, SCS_UPLOAD = 2, CS_ABORT = 4,
                     CCS_DOWNLOAD_SEGMENT = 0, CCS_UPLOAD_SEGMENT = 3, SCS_UPLOAD_SEGMENT = 0, SCS_DOWNLOAD_SEGMENT = 1;
static const uint32_t ABORT_COMMAND = 0x05040001, ABORT_READ_ONLY = 0x06010002, ABORT_NO_OBJECT = 0x06020000,
                      ABORT_LENGTH = 0x06070010, ABORT_TOO_LONG = 0x06070012, ABORT_RANGE = 0x06090030,
                      ABORT_GENERAL = 0x08000000, ABORT_TOGGLE = 0x05030000;
// the longest segmented object here (a display's text)
static const uint16_t MAX_SEGMENTED = 64;

static uint8_t nodeId;
static CoObject *objects;
static uint16_t objectCount;
static CoTPDO *tpdos;
static uint8_t tpdoCount;
static uint16_t *heartbeatMs;
static CoSend sendFrame;
static CoNmtState state = CO_BOOTUP;
static unsigned long lastHeartbeatAt = 0;

// a segmented transfer in progress
static struct {
  bool active, download, toggle;
  const CoObject *object;
  uint8_t buf[MAX_SEGMENTED];
  uint16_t len, pos;
} seg;

static const CoObject *find(uint16_t index, uint8_t sub) {
  for (uint16_t i = 0; i < objectCount; i++)
    if (objects[i].index == index && objects[i].sub == sub) return &objects[i];
  return nullptr;
}

void coInit(uint8_t id, CoObject *objs, uint16_t count, CoTPDO *pdos, uint8_t pdoCount, uint16_t *hbMs, CoSend send) {
  nodeId = id;
  objects = objs;
  objectCount = count;
  tpdos = pdos;
  tpdoCount = pdoCount;
  heartbeatMs = hbMs;
  sendFrame = send;
  // the boot-up message, then pre-operational - the bus's NMT master starts the node
  const uint8_t bootup = CO_BOOTUP;
  sendFrame(COB_HEARTBEAT + nodeId, &bootup, 1);
  state = CO_PRE_OPERATIONAL;
}

CoNmtState coState() { return state; }

static void abortSdo(uint16_t index, uint8_t sub, uint32_t code) {
  uint8_t b[8] = {(uint8_t)(CS_ABORT << 5), (uint8_t)index, (uint8_t)(index >> 8), sub,
                  (uint8_t)code, (uint8_t)(code >> 8), (uint8_t)(code >> 16), (uint8_t)(code >> 24)};
  sendFrame(COB_SDO_TX + nodeId, b, 8);
}

// a segment of the transfer in progress
static void segment(const uint8_t *req) {
  const uint8_t ccs = req[0] >> 5;
  const bool toggle = req[0] & 0x10;
  if (!seg.active || seg.download != (ccs == CCS_DOWNLOAD_SEGMENT)) return abortSdo(0, 0, ABORT_COMMAND);
  const uint16_t index = seg.object->index;
  const uint8_t sub = seg.object->sub;
  if (toggle != seg.toggle) {
    seg.active = false;
    return abortSdo(index, sub, ABORT_TOGGLE);
  }
  uint8_t b[8] = {0};
  if (seg.download) {
    const uint8_t n = 7 - ((req[0] >> 1) & 0x07);
    if (seg.len + n > seg.object->size) {
      seg.active = false;
      return abortSdo(index, sub, ABORT_TOO_LONG);
    }
    memcpy(seg.buf + seg.len, req + 1, n);
    seg.len += n;
    if (req[0] & 0x01) {  // the last: applied, padded to the object's size
      seg.active = false;
      memset(seg.buf + seg.len, 0, seg.object->size - seg.len);
      if (seg.object->onWrite && !seg.object->onWrite(seg.object, seg.buf)) return abortSdo(index, sub, ABORT_RANGE);
      memcpy(seg.object->data, seg.buf, seg.object->size);
    } else {
      seg.toggle = !seg.toggle;
    }
    b[0] = (uint8_t)(SCS_DOWNLOAD_SEGMENT << 5 | (req[0] & 0x10));
    sendFrame(COB_SDO_TX + nodeId, b, 8);
    return;
  }
  uint16_t n = seg.len - seg.pos;
  if (n > 7) n = 7;
  memcpy(b + 1, seg.buf + seg.pos, n);
  seg.pos += n;
  b[0] = (uint8_t)(SCS_UPLOAD_SEGMENT << 5 | (req[0] & 0x10) | (7 - n) << 1);
  if (seg.pos >= seg.len) {
    b[0] |= 0x01;
    seg.active = false;
  } else {
    seg.toggle = !seg.toggle;
  }
  sendFrame(COB_SDO_TX + nodeId, b, 8);
}

static void sdo(const uint8_t *req) {
  const uint8_t ccs = req[0] >> 5;
  if (ccs == CCS_DOWNLOAD_SEGMENT || ccs == CCS_UPLOAD_SEGMENT) return segment(req);
  const uint16_t index = req[1] | (req[2] << 8);
  const uint8_t sub = req[3];
  const CoObject *o = find(index, sub);
  seg.active = false;  // a new request ends any transfer in progress
  if (ccs == CCS_UPLOAD) {
    if (!o) return abortSdo(index, sub, ABORT_NO_OBJECT);
    if (o->size > 4) {  // segmented: the size now, the bytes in the segments asked for
      seg.active = true;
      seg.download = false;
      seg.toggle = false;
      seg.object = o;
      seg.len = o->size > MAX_SEGMENTED ? MAX_SEGMENTED : o->size;
      seg.pos = 0;
      memcpy(seg.buf, o->data, seg.len);
      uint8_t b[8] = {(uint8_t)(SCS_UPLOAD << 5 | 0x01), req[1], req[2], sub, (uint8_t)seg.len, (uint8_t)(seg.len >> 8), 0, 0};
      sendFrame(COB_SDO_TX + nodeId, b, 8);
      return;
    }
    uint8_t b[8] = {(uint8_t)(SCS_UPLOAD << 5 | (4 - o->size) << 2 | 0x03), req[1], req[2], sub, 0, 0, 0, 0};
    memcpy(b + 4, o->data, o->size);
    sendFrame(COB_SDO_TX + nodeId, b, 8);
    return;
  }
  if (ccs == CCS_DOWNLOAD) {
    if (!o) return abortSdo(index, sub, ABORT_NO_OBJECT);
    if (o->access != CO_RW) return abortSdo(index, sub, ABORT_READ_ONLY);
    if (!(req[0] & 0x02)) {  // segmented: the size (when indicated) in bytes 4-7
      uint32_t size = (req[0] & 0x01) ? (req[4] | req[5] << 8 | (uint32_t)req[6] << 16 | (uint32_t)req[7] << 24) : o->size;
      if (o->size <= 4 || o->size > MAX_SEGMENTED || size > o->size) return abortSdo(index, sub, ABORT_LENGTH);
      seg.active = true;
      seg.download = true;
      seg.toggle = false;
      seg.object = o;
      seg.len = 0;
      uint8_t b[8] = {(uint8_t)(SCS_DOWNLOAD << 5), req[1], req[2], sub, 0, 0, 0, 0};
      sendFrame(COB_SDO_TX + nodeId, b, 8);
      return;
    }
    const uint8_t size = (req[0] & 0x01) ? 4 - ((req[0] >> 2) & 0x03) : 4;
    if (size != o->size) return abortSdo(index, sub, ABORT_LENGTH);
    if (o->onWrite && !o->onWrite(o, req + 4)) return abortSdo(index, sub, ABORT_RANGE);
    memcpy(o->data, req + 4, size);
    uint8_t b[8] = {(uint8_t)(SCS_DOWNLOAD << 5), req[1], req[2], sub, 0, 0, 0, 0};
    sendFrame(COB_SDO_TX + nodeId, b, 8);
    return;
  }
  abortSdo(index, sub, ABORT_COMMAND);
}

bool coReceive(uint32_t id, const uint8_t *data, uint8_t len) {
  if (id == COB_NMT && len >= 2) {
    if (data[1] != nodeId && data[1] != 0) return true;
    switch (data[0]) {
      case 0x01: state = CO_OPERATIONAL; break;
      case 0x02: state = CO_STOPPED; break;
      case 0x80: state = CO_PRE_OPERATIONAL; break;
      case 0x81:  // reset node / communication - start over: the boot-up, pre-operational
      case 0x82: {
        const uint8_t bootup = CO_BOOTUP;
        sendFrame(COB_HEARTBEAT + nodeId, &bootup, 1);
        state = CO_PRE_OPERATIONAL;
        break;
      }
    }
    return true;
  }
  if (id == COB_SDO_RX + nodeId && len == 8) {
    if (state != CO_STOPPED) sdo(data);  // a stopped node answers no SDO
    return true;
  }
  return false;
}

void coSendTpdo(uint8_t index) {
  // a sample taken while the node isn't Operational isn't kept for later - its number tells it was missed
  if (index < tpdoCount && state == CO_OPERATIONAL) tpdos[index].due = true;
}

void coProcess(unsigned long now) {
  if (*heartbeatMs > 0 && now - lastHeartbeatAt >= *heartbeatMs) {
    lastHeartbeatAt = now;
    const uint8_t s = state;
    sendFrame(COB_HEARTBEAT + nodeId, &s, 1);
  }
  if (state != CO_OPERATIONAL) return;  // PDOs flow in Operational only
  for (uint8_t t = 0; t < tpdoCount; t++) {
    CoTPDO &p = tpdos[t];
    if (p.onEvent ? !p.due : (p.eventMs == 0 || now - p.lastSentAt < p.eventMs)) continue;
    p.due = false;
    p.lastSentAt = now;
    uint8_t b[8], len = 0;
    for (uint8_t m = 0; m < p.count; m++) {
      const CoObject *o = find(p.map[m].index, p.map[m].sub);
      if (!o || len + o->size > 8) break;
      memcpy(b + len, o->data, o->size);
      len += o->size;
    }
    sendFrame(p.cobId, b, len);
  }
}
