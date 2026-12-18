package sparkplug

import (
	"fmt"
	"time"

	paho "github.com/eclipse/paho.mqtt.golang"
)

// PahoDial opens real MQTT sessions to `broker` (tcp://host:1883); username /
// password - empty for an anonymous broker. No automatic reconnect: a new
// session must carry the next bdSeq in its Will, so the node reconnects itself.
func PahoDial(broker, username, password string, timeout time.Duration) Dial {
	return func(clientID, willTopic string, willPayload []byte, onLost func(error)) (Conn, error) {
		opts := paho.NewClientOptions().
			AddBroker(broker).
			SetClientID(clientID).
			SetCleanSession(true).
			SetAutoReconnect(false).
			SetConnectRetry(false).
			SetOrderMatters(false).
			SetConnectTimeout(timeout).
			SetBinaryWill(willTopic, willPayload, 1, false).
			SetConnectionLostHandler(func(_ paho.Client, err error) { onLost(err) })
		if username != "" {
			opts.SetUsername(username).SetPassword(password)
		}
		c := paho.NewClient(opts)
		tok := c.Connect()
		if !tok.WaitTimeout(timeout) {
			return nil, fmt.Errorf("connecting to %s timed out", broker)
		}
		if err := tok.Error(); err != nil {
			return nil, err
		}
		return &pahoConn{c: c, timeout: timeout}, nil
	}
}

type pahoConn struct {
	c       paho.Client
	timeout time.Duration
}

func (p *pahoConn) Publish(topic string, qos byte, retain bool, payload []byte) error {
	tok := p.c.Publish(topic, qos, retain, payload)
	if !tok.WaitTimeout(p.timeout) {
		return fmt.Errorf("publishing %s timed out", topic)
	}
	return tok.Error()
}

func (p *pahoConn) Subscribe(topic string, qos byte, handler func(string, []byte)) error {
	tok := p.c.Subscribe(topic, qos, func(_ paho.Client, m paho.Message) { handler(m.Topic(), m.Payload()) })
	if !tok.WaitTimeout(p.timeout) {
		return fmt.Errorf("subscribing %s timed out", topic)
	}
	return tok.Error()
}

func (p *pahoConn) Connected() bool { return p.c.IsConnectionOpen() }

func (p *pahoConn) Close() { p.c.Disconnect(250) }
