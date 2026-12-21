FROM golang:1.25-alpine3.22 AS build
WORKDIR /workspace/apps/device-service
RUN apk add --no-cache git

COPY apps/device-service/go.mod apps/device-service/go.sum ./
RUN go mod download

COPY apps/device-service .
RUN CGO_ENABLED=0 go build -trimpath -o /out/device-service ./cmd \
 && CGO_ENABLED=0 go build -trimpath -o /out/device-emulator ./cmd/device-emulator \
 && CGO_ENABLED=0 go build -trimpath -o /out/can-hub ./cmd/can-hub

# The node types' descriptions (devices/nodes/<type>/node.yaml) - the device
# emulator's library; only the node.yaml files, not the firmware beside them.
FROM alpine:3.22 AS library
COPY devices/nodes /src/nodes
RUN cd /src/nodes && for f in */node.yaml; do mkdir -p "/library/nodes/${f%/node.yaml}" && cp "$f" "/library/nodes/$f"; done

# The device emulator (cmd/device-emulator) - devices standing in for real ones
# on their real protocols, built from the node types' descriptions (a demo's and
# a test bench's "plant behind the bus"): `target: device-emulator` in a compose
# file; the default target stays the service. A project's own node types - a
# volume added to EMULATOR_LIBRARY.
FROM alpine:3.22 AS device-emulator
RUN apk add --no-cache dumb-init && apk --no-cache upgrade
COPY --from=build /out/device-emulator /usr/local/bin/device-emulator
COPY --from=library /library/nodes /library/nodes
ENV EMULATOR_LIBRARY=/library/nodes
ENTRYPOINT ["dumb-init", "--"]
CMD ["device-emulator"]

# The software CAN bus (cmd/can-hub) - a demo stack without a CAN interface:
# `target: can-hub`.
FROM alpine:3.22 AS can-hub
RUN apk add --no-cache dumb-init && apk --no-cache upgrade
COPY --from=build /out/can-hub /usr/local/bin/can-hub
ENTRYPOINT ["dumb-init", "--"]
CMD ["can-hub"]

FROM alpine:3.22 AS runtime
RUN apk add --no-cache dumb-init && apk --no-cache upgrade
WORKDIR /app
COPY --from=build /out/device-service ./device-service
COPY --from=build /workspace/apps/device-service/res ./res
EXPOSE 59999
ENTRYPOINT ["dumb-init", "--"]
CMD ["./device-service", "-cp=keeper.http://edgex-core-keeper:59890", "--registry"]
