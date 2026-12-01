# Raspberry Control Board - PCB design

The printed circuit boards of the [control node](../docs/README.md): the carrier board that holds the whole
control unit (the Raspberry Pi 4, the control node on a Blue Pill, the Pi's CAN interface, the 24 V power with
its monitoring, the operator I/O) and the small GPIO bridge between the Pi's header and the carrier.

**Status: rev 0.4 - designed, not manufactured yet.** The schematic and the layout are complete and pass the
electrical and design rule checks; the same circuit runs as a hand-wired prototype on a perfboard. The files will
be updated after the first boards are made and tested.

## Contents

| Path | What |
|---|---|
| `rcb.kicad_pro`, `rcb.kicad_sch`, `rcb.kicad_pcb` | the carrier board, KiCad 9 (100 x 185 mm, 2 layers) |
| `rcb.kicad_sym`, `rcb.pretty/`, `3d/` | its own symbols, footprints and 3D models (the modules: Blue Pill, WCMCU-230, INA226, AHT20, XY-3606, the Pi's outline) |
| `bridge/` | the GPIO bridge board (50.8 x 18.4 mm) |
| [rcb-gerbers.zip](fabrication/rcb-gerbers.zip), [rcb-bridge-gerbers.zip](fabrication/rcb-bridge-gerbers.zip) | Gerbers and Excellon drill files - ready for a PCB fab |
| [rcb-bom.csv](fabrication/rcb-bom.csv), [rcb-bridge-bom.csv](fabrication/rcb-bridge-bom.csv) | the bill of materials, grouped by value and footprint |
| [rcb-positions.csv](fabrication/rcb-positions.csv), [rcb-bridge-positions.csv](fabrication/rcb-bridge-positions.csv) | component positions (both sides) |

The KiCad files: [this folder in the repository](./). The schematics as PDF and the renders are in
[`../docs/images/`](../docs/images/);
the wiring of the modules to the Blue Pill - [`../docs/wiring.md`](../docs/wiring.md); the firmware -
[`../firmware/`](../firmware/).

## Ordering the boards

Upload a `*-gerbers.zip` above to any PCB fab as is: 2 layers, 1.6 mm FR-4, 1 oz copper, HASL. Every module sits in a
socket (1xN female headers), so the board needs only through-hole soldering; the parts list is the BOM above plus
the modules from the [node's documentation](../docs/README.md).

## License

Apache License 2.0, like the rest of the Nexus Edge Library (the repository's `LICENSE`). The design is provided
as is, without warranty: check it against your own parts before ordering.
