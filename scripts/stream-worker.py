"""Reuse yt-dlp's extractor and HTTP session. Only return audio metadata."""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[2]).resolve()))
import yt_dlp

options = {
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "skip_download": True,
    "socket_timeout": 10,
    "format": "bestaudio[protocol=https]",
    "extractor_args": {"youtube": {"skip": ["hls", "dash"]}},
    "js_runtimes": {"node": {"path": sys.argv[1]}},
}
fields = ("url", "acodec", "vcodec", "protocol", "ext", "has_drm", "abr")
with yt_dlp.YoutubeDL(options) as client:
    for line in sys.stdin:
        video = line.strip()
        if not re.fullmatch(r"[a-zA-Z0-9_-]{11}", video):
            break
        try:
            info = client.extract_info("https://www.youtube.com/watch?v=" + video, download=False)
            formats = [
                {field: item.get(field) for field in fields}
                for item in info.get("formats", [])
                if item.get("vcodec") == "none" and item.get("protocol") == "https"
            ]
            print(json.dumps(formats), flush=True)
        except yt_dlp.utils.DownloadError:
            print("[]", flush=True)
