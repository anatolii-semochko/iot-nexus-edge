package canopen

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// EDS is the node's electronic data sheet (CiA 306 INI format): its identity,
// the objects of its dictionary with their types and access - for a PLC's or a
// configuration tool's import. Values that change (the tags) carry no default.
func EDS(c *Config, vendorID uint32, now time.Time) string {
	var b strings.Builder
	w := func(format string, a ...any) { fmt.Fprintf(&b, format+"\r\n", a...) }
	date := now.Format("01-02-2006")
	w("[FileInfo]")
	w("FileName=nexus-edge-node-%d.eds", c.NodeID)
	w("FileVersion=1")
	w("FileRevision=0")
	w("EDSVersion=4.0")
	w("Description=Nexus Edge - %s", c.ProcessName)
	w("CreationDate=%s", date)
	w("CreatedBy=Nexus Edge interface-service")
	w("")
	w("[DeviceInfo]")
	w("VendorName=Nexus Edge")
	w("VendorNumber=0x%08X", vendorID)
	w("ProductName=%s", c.ProcessName)
	w("ProductNumber=0x%08X", c.ProcessID)
	w("RevisionNumber=0x00000001")
	for _, r := range []int{10, 20, 50, 125, 250, 500, 800, 1000} {
		w("BaudRate_%d=1", r)
	}
	w("SimpleBootUpMaster=0")
	w("SimpleBootUpSlave=1")
	w("Granularity=8")
	w("DynamicChannelsSupported=0")
	w("GroupMessaging=0")
	w("NrOfRXPDO=0")
	w("NrOfTXPDO=1")
	w("LSS_Supported=0")
	w("")
	w("[DummyUsage]")
	for i := 1; i <= 7; i++ {
		w("Dummy%04X=0", i)
	}
	w("")

	type entry struct {
		name, dataType, access, def string
		pdo                         bool
	}
	type obj struct {
		name    string
		entries map[uint8]entry
	}
	objs := map[uint16]*obj{}
	add := func(index uint16, sub uint8, objName string, e entry) {
		o, ok := objs[index]
		if !ok {
			o = &obj{name: objName, entries: map[uint8]entry{}}
			objs[index] = o
		}
		o.entries[sub] = e
	}
	hex := func(code uint16) string { return fmt.Sprintf("0x%04X", code) }
	add(0x1000, 0, "Device type", entry{"Device type", hex(0x0007), "ro", "0x00000000", false})
	add(0x1001, 0, "Error register", entry{"Error register", hex(0x0005), "ro", "0", false})
	add(0x1017, 0, "Producer heartbeat time", entry{"Producer heartbeat time", hex(0x0006), "ro", fmt.Sprint(c.HeartbeatMs), false})
	add(0x1018, 0, "Identity object", entry{"Highest sub-index supported", hex(0x0005), "ro", "4", false})
	add(0x1018, 1, "", entry{"Vendor-ID", hex(0x0007), "ro", fmt.Sprintf("0x%08X", vendorID), false})
	add(0x1018, 2, "", entry{"Product code", hex(0x0007), "ro", fmt.Sprintf("0x%08X", c.ProcessID), false})
	add(0x1018, 3, "", entry{"Revision number", hex(0x0007), "ro", "0x00000001", false})
	add(0x1018, 4, "", entry{"Serial number", hex(0x0007), "ro", fmt.Sprintf("0x%08X", c.ProcessID), false})
	add(0x1800, 0, "TPDO communication parameter", entry{"Highest sub-index supported", hex(0x0005), "ro", "5", false})
	add(0x1800, 1, "", entry{"COB-ID used by TPDO", hex(0x0007), "ro", fmt.Sprintf("0x%08X", tpdoCOB(c)), false})
	add(0x1800, 2, "", entry{"Transmission type", hex(0x0005), "ro", "254", false})
	add(0x1800, 5, "", entry{"Event timer", hex(0x0006), "ro", fmt.Sprint(c.TPDO.PeriodMs), false})
	add(0x1A00, 0, "TPDO mapping parameter", entry{"Number of mapped objects", hex(0x0005), "ro", fmt.Sprint(len(c.TPDO.Tags)), false})
	for i, n := range c.TPDO.Tags {
		add(0x1A00, uint8(i+1), "", entry{fmt.Sprintf("Mapped object %d", i+1), hex(0x0007), "ro", fmt.Sprintf("0x%08X", mapping(c.tag(n))), false})
	}
	for idx, max := range c.records() {
		add(idx, 0, fmt.Sprintf("Object 0x%04X", idx), entry{"Highest sub-index supported", hex(0x0005), "ro", fmt.Sprint(max), false})
	}
	inPDO := map[string]bool{}
	for _, n := range c.TPDO.Tags {
		inPDO[n] = true
	}
	for _, t := range c.Tags {
		access := "ro"
		if c.Writes && t.Write {
			access = "rw"
		}
		add(t.index, uint8(t.Subindex), t.Name, entry{t.Name, hex(dataTypes[t.DataType].code), access, "", inPDO[t.Name]})
	}

	var mandatory, optional, manufacturer []uint16
	for idx := range objs {
		switch {
		case idx == 0x1000 || idx == 0x1001 || idx == 0x1018:
			mandatory = append(mandatory, idx)
		case idx >= 0x2000 && idx <= 0x5FFF:
			manufacturer = append(manufacturer, idx)
		default:
			optional = append(optional, idx)
		}
	}
	list := func(section string, idxs []uint16) {
		sort.Slice(idxs, func(i, j int) bool { return idxs[i] < idxs[j] })
		w("[%s]", section)
		w("SupportedObjects=%d", len(idxs))
		for i, idx := range idxs {
			w("%d=0x%04X", i+1, idx)
		}
		w("")
		for _, idx := range idxs {
			o := objs[idx]
			subs := make([]int, 0, len(o.entries))
			for s := range o.entries {
				subs = append(subs, int(s))
			}
			sort.Ints(subs)
			single := len(subs) == 1 && subs[0] == 0
			if single {
				e := o.entries[0]
				w("[%04X]", idx)
				w("ParameterName=%s", e.name)
				w("ObjectType=0x7")
				w("DataType=%s", e.dataType)
				w("AccessType=%s", e.access)
				w("DefaultValue=%s", e.def)
				w("PDOMapping=%d", map[bool]int{false: 0, true: 1}[e.pdo])
				w("")
				continue
			}
			name := o.name
			if name == "" {
				name = fmt.Sprintf("Object 0x%04X", idx)
			}
			w("[%04X]", idx)
			w("ParameterName=%s", name)
			w("ObjectType=0x9")
			w("SubNumber=%d", len(subs))
			w("")
			for _, s := range subs {
				e := o.entries[uint8(s)]
				w("[%04Xsub%X]", idx, s)
				w("ParameterName=%s", e.name)
				w("ObjectType=0x7")
				w("DataType=%s", e.dataType)
				w("AccessType=%s", e.access)
				w("DefaultValue=%s", e.def)
				w("PDOMapping=%d", map[bool]int{false: 0, true: 1}[e.pdo])
				w("")
			}
		}
	}
	list("MandatoryObjects", mandatory)
	list("OptionalObjects", optional)
	list("ManufacturerObjects", manufacturer)
	return b.String()
}
