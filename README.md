# clip-watcher

```
./watch.sh <twitch_channel> [--min 15] [--ratio 2.5] [--cooldown 30] [--model base] [--quality best]
```

1. streamlink records the live stream to `rec/<channel>_<time>.ts`
2. Chat is read anonymously over IRC (`irc.chat.twitch.tv:6667`, `NICK justinfan12345`, no token)
3. Messages are counted in 10 s buckets; a spike = `ratio` × median of the last 3 min **and** ≥ `--min` messages (needs 1 min of history first; `--cooldown` seconds between clips)
4. Each spike → ffmpeg cuts 20 s before + 10 s after into `clips/`, center-cropped to 9:16 (1080×1920)
5. Whisper writes a matching `.srt` next to each clip (`--model none` to skip)

Install: `ffmpeg`, then `pip install streamlink openai-whisper`.

Tips: quiet chats need `--min 5`; it only works while the channel is live; only clip streamers who allow it. Ctrl-C stops recording and finishes any pending clips.
