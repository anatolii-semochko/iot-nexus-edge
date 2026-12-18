FROM golang:1.25-alpine3.22 AS build
WORKDIR /workspace/apps/interface-service

COPY apps/interface-service/go.mod apps/interface-service/go.sum ./
RUN go mod download

COPY apps/interface-service .
RUN CGO_ENABLED=0 go build -trimpath -o /out/interface-service ./cmd/interface-service

FROM alpine:3.22 AS runtime
RUN apk add --no-cache dumb-init && apk --no-cache upgrade
COPY --from=build /out/interface-service /usr/local/bin/interface-service
# Modbus TCP (MODBUS_SERVER_LISTEN), OPC UA (OPCUA_LISTEN_PORT)
EXPOSE 502 4840
ENTRYPOINT ["dumb-init", "--"]
CMD ["interface-service"]
