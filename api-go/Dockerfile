FROM golang:1.22-alpine AS b
WORKDIR /src
COPY api-go/go.mod api-go/main.go ./
RUN go mod tidy && CGO_ENABLED=0 go build -ldflags="-s -w" -o /api .
FROM alpine:3.20
WORKDIR /app
COPY --from=b /api /app/api
COPY api-go/schema.sql api-go/acl.json api-go/seed.json ./
USER nobody
CMD ["/app/api"]
