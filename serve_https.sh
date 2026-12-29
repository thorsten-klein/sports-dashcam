#!/bin/bash
# HTTPS server for Sports-Dashcam.
# Phones need HTTPS to use the camera.
# Creates a self-signed certificate on first run.

PORT=8017
CERT_DIR="$(cd "$(dirname "$0")" && pwd)/.cert"
CERT="$CERT_DIR/cert.pem"
KEY="$CERT_DIR/key.pem"

# Find the LAN IP that the phone can reach.
# In WSL, Linux only has an internal NAT address. So ask Windows.
# Start PowerShell through /init. WSL can lose its hook for .exe files,
# and then a direct start fails with "Exec format error".
detect_lan_ip() {
    if grep -qi microsoft /proc/version 2> /dev/null && command -v powershell.exe &> /dev/null; then
        /init "$(command -v powershell.exe)" -NoProfile -Command \
            '(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq "Up" }).IPv4Address.IPAddress' \
            2> /dev/null | tr -d '\r' | head -n 1
    elif command -v ip &> /dev/null; then
        ip route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p'
    elif command -v ipconfig &> /dev/null; then
        ipconfig getifaddr en0 2> /dev/null # macOS
    fi
}

# Override with: LAN_IP=1.2.3.4 ./serve_https.sh
LAN_IP="${LAN_IP:-$(detect_lan_ip)}"
if [ -z "$LAN_IP" ]; then
    echo "Error: could not find the LAN IP. Set it by hand: LAN_IP=1.2.3.4 $0"
    exit 1
fi

if ! command -v npx &> /dev/null; then
    echo "Error: npx (Node.js) not found."
    exit 1
fi

# New certificate on first run, or when the LAN IP has changed.
if [ ! -f "$CERT" ] || [ ! -f "$KEY" ] || \
        ! openssl x509 -in "$CERT" -noout -ext subjectAltName 2> /dev/null | grep -q "IP Address:$LAN_IP\b"; then
    if ! command -v openssl &> /dev/null; then
        echo "Error: openssl not found."
        exit 1
    fi
    echo "Creating self-signed certificate in $CERT_DIR"
    mkdir -p "$CERT_DIR"
    openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
        -keyout "$KEY" -out "$CERT" \
        -subj "/CN=sports-dashcam" \
        -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:$LAN_IP" \
        2> /dev/null || { echo "Error: could not create certificate."; exit 1; }
fi

echo "Starting Sports-Dashcam on https://localhost:$PORT"
echo "From the LAN: https://$LAN_IP:$PORT"
echo "The certificate is self-signed. Accept the browser warning once."
echo "Press Ctrl+C to stop"

# Node's http-server handles TLS and kept-alive connections well.
# A Python server failed here: Chrome reported ERR_TOO_MANY_RETRIES
# for styles.css on the first load.
cd "$(dirname "$0")"
exec npx --yes http-server@14.1.1 -S -C "$CERT" -K "$KEY" -p "$PORT" -a 0.0.0.0 -c-1 --silent
