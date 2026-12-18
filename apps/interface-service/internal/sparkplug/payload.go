// Package sparkplug is the interface-service's Sparkplug B adapter: each
// sparkplug-b process is one edge node on the MQTT broker - its tags published
// as metrics (NBIRTH / DBIRTH, then NDATA / DDATA by exception), its NDEATH the
// session's Will, a host's commands (NCMD / DCMD) turned into the devices'
// commands as the person the process acts for. Sparkplug 3.0 (Eclipse
// Sparkplug; the payload - Eclipse Tahu's sparkplug_b.proto).
package sparkplug

import (
	"errors"
	"fmt"
	"math"

	"google.golang.org/protobuf/encoding/protowire"
)

// The DataType values of sparkplug_b.proto used here.
const (
	TypeInt64   uint32 = 4
	TypeDouble  uint32 = 10
	TypeBoolean uint32 = 11
	TypeString  uint32 = 12
)

// Metric is one metric of a payload (the fields used here). Value: bool,
// float64, int64 or string; nil with IsNull.
type Metric struct {
	Name      string
	Alias     uint64
	HasAlias  bool
	Timestamp uint64
	Datatype  uint32
	IsNull    bool
	Value     any
}

// Payload is a Sparkplug B payload (the fields used here). Seq is absent from NDEATH.
type Payload struct {
	Timestamp uint64
	Metrics   []Metric
	Seq       *uint64
}

// Encode is the payload's protobuf bytes.
func Encode(p Payload) []byte {
	var b []byte
	b = protowire.AppendTag(b, 1, protowire.VarintType)
	b = protowire.AppendVarint(b, p.Timestamp)
	for _, m := range p.Metrics {
		b = protowire.AppendTag(b, 2, protowire.BytesType)
		b = protowire.AppendBytes(b, encodeMetric(m))
	}
	if p.Seq != nil {
		b = protowire.AppendTag(b, 3, protowire.VarintType)
		b = protowire.AppendVarint(b, *p.Seq)
	}
	return b
}

func encodeMetric(m Metric) []byte {
	var b []byte
	if m.Name != "" {
		b = protowire.AppendTag(b, 1, protowire.BytesType)
		b = protowire.AppendString(b, m.Name)
	}
	if m.HasAlias {
		b = protowire.AppendTag(b, 2, protowire.VarintType)
		b = protowire.AppendVarint(b, m.Alias)
	}
	b = protowire.AppendTag(b, 3, protowire.VarintType)
	b = protowire.AppendVarint(b, m.Timestamp)
	b = protowire.AppendTag(b, 4, protowire.VarintType)
	b = protowire.AppendVarint(b, uint64(m.Datatype))
	if m.IsNull || m.Value == nil {
		b = protowire.AppendTag(b, 7, protowire.VarintType)
		return protowire.AppendVarint(b, 1)
	}
	switch v := m.Value.(type) {
	case bool:
		b = protowire.AppendTag(b, 14, protowire.VarintType)
		b = protowire.AppendVarint(b, protowire.EncodeBool(v))
	case int64:
		b = protowire.AppendTag(b, 11, protowire.VarintType)
		b = protowire.AppendVarint(b, uint64(v))
	case float64:
		b = protowire.AppendTag(b, 13, protowire.Fixed64Type)
		b = protowire.AppendFixed64(b, math.Float64bits(v))
	case string:
		b = protowire.AppendTag(b, 15, protowire.BytesType)
		b = protowire.AppendString(b, v)
	}
	return b
}

// Decode reads a payload (a host's NCMD / DCMD); unknown fields are skipped.
func Decode(b []byte) (Payload, error) {
	var p Payload
	for len(b) > 0 {
		num, typ, n := protowire.ConsumeTag(b)
		if n < 0 {
			return p, protowire.ParseError(n)
		}
		b = b[n:]
		switch {
		case num == 1 && typ == protowire.VarintType:
			v, n := protowire.ConsumeVarint(b)
			if n < 0 {
				return p, protowire.ParseError(n)
			}
			p.Timestamp, b = v, b[n:]
		case num == 2 && typ == protowire.BytesType:
			mb, n := protowire.ConsumeBytes(b)
			if n < 0 {
				return p, protowire.ParseError(n)
			}
			m, err := decodeMetric(mb)
			if err != nil {
				return p, err
			}
			p.Metrics, b = append(p.Metrics, m), b[n:]
		case num == 3 && typ == protowire.VarintType:
			v, n := protowire.ConsumeVarint(b)
			if n < 0 {
				return p, protowire.ParseError(n)
			}
			p.Seq, b = &v, b[n:]
		default:
			n := protowire.ConsumeFieldValue(num, typ, b)
			if n < 0 {
				return p, protowire.ParseError(n)
			}
			b = b[n:]
		}
	}
	return p, nil
}

func decodeMetric(b []byte) (Metric, error) {
	var m Metric
	for len(b) > 0 {
		num, typ, n := protowire.ConsumeTag(b)
		if n < 0 {
			return m, protowire.ParseError(n)
		}
		b = b[n:]
		var used int
		switch {
		case num == 1 && typ == protowire.BytesType:
			var s string
			s, used = protowire.ConsumeString(b)
			m.Name = s
		case typ == protowire.VarintType && (num == 2 || num == 3 || num == 4 || num == 7 || num == 10 || num == 11 || num == 14):
			var v uint64
			v, used = protowire.ConsumeVarint(b)
			switch num {
			case 2:
				m.Alias, m.HasAlias = v, true
			case 3:
				m.Timestamp = v
			case 4:
				m.Datatype = uint32(v)
			case 7:
				m.IsNull = v != 0
			case 10:
				m.Value = float64(uint32(v))
			case 11:
				m.Value = float64(int64(v))
			case 14:
				m.Value = v != 0
			}
		case num == 12 && typ == protowire.Fixed32Type:
			var v uint32
			v, used = protowire.ConsumeFixed32(b)
			m.Value = float64(math.Float32frombits(v))
		case num == 13 && typ == protowire.Fixed64Type:
			var v uint64
			v, used = protowire.ConsumeFixed64(b)
			m.Value = math.Float64frombits(v)
		case num == 15 && typ == protowire.BytesType:
			var s string
			s, used = protowire.ConsumeString(b)
			m.Value = s
		default:
			used = protowire.ConsumeFieldValue(num, typ, b)
		}
		if used < 0 {
			return m, protowire.ParseError(used)
		}
		b = b[used:]
	}
	if m.Name == "" && !m.HasAlias {
		return m, errors.New("a metric with neither a name nor an alias")
	}
	return m, nil
}

// Topic is a Sparkplug B topic: spBv1.0/group/type/node[/device].
func Topic(group, msgType, node, device string) string {
	if device == "" {
		return fmt.Sprintf("spBv1.0/%s/%s/%s", group, msgType, node)
	}
	return fmt.Sprintf("spBv1.0/%s/%s/%s/%s", group, msgType, node, device)
}
