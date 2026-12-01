#!/bin/bash
# Simple HTTP server for Sports-Dashcam
# Run this script to serve the app

PORT=8007

echo "Starting Sports-Dashcam on http://localhost:$PORT"
echo "Press Ctrl+C to stop"

# No caching: after a change, a normal reload gets the new code
if command -v python3 &> /dev/null; then
    python3 -c '
import http.server, sys
class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
http.server.ThreadingHTTPServer(("", int(sys.argv[1])), NoCache).serve_forever()
' $PORT
elif command -v python &> /dev/null; then
    python -m SimpleHTTPServer $PORT
else
    echo "Error: Python not found. Please install Python to run the server."
    exit 1
fi
