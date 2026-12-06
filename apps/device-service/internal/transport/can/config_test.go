package can

import (
	"testing"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/common"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
)

func TestMappingOfDeviceOverride(t *testing.T) {
	attrs := map[string]any{"canId": "0x301", "byteOffset": 2}

	plain, err := configFrom(models.ProtocolProperties{"bus": "can0"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := plain.mappingOf(attrs, common.ValueTypeFloat32)
	if err != nil || m.ArbitrationID != 0x301 || m.ByteOffset != 2 || m.Length != 4 {
		t.Fatalf("profile mapping: %+v %v", m, err)
	}

	own, err := configFrom(models.ProtocolProperties{"bus": "can0", "canId": "0x321", "byteOffset": "0"})
	if err != nil {
		t.Fatal(err)
	}
	m, err = own.mappingOf(attrs, common.ValueTypeFloat32)
	if err != nil || m.ArbitrationID != 0x321 || m.ByteOffset != 0 {
		t.Fatalf("device override: %+v %v", m, err)
	}
	// the profile's own attributes stay untouched
	if attrs["canId"] != "0x301" {
		t.Fatalf("profile attributes changed: %v", attrs)
	}

	// a profile resource without canId - the device supplies it
	m, err = own.mappingOf(map[string]any{}, common.ValueTypeUint32)
	if err != nil || m.ArbitrationID != 0x321 {
		t.Fatalf("device-only canId: %+v %v", m, err)
	}

	if _, err := configFrom(models.ProtocolProperties{"bus": "can0", "canId": "zz"}); err == nil {
		t.Fatal("bad canId accepted")
	}
}
