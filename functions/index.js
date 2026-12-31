const { onRequest } = require("firebase-functions/v2/https");
const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");

exports.tts = onRequest({ cors: true, timeoutSeconds: 60, memory: "256MiB" }, async (req, res) => {
  const text = req.query.text;
  const voice = req.query.voice || "zh-TW-HsiaoChenNeural";
  const rate = req.query.rate || "+20%";
  if (typeof text !== "string" || !text.trim() || text.length > 2000 ||
      typeof voice !== "string" || !/^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(voice) ||
      typeof rate !== "string" || !/^[+-]\d{1,3}%$/.test(rate)) {
    res.status(400).send("Invalid text, voice or rate");
    return;
  }

  let tts;
  let timer;
  let expired = false;
  try {
    const synthesize = async (selectedVoice) => {
      tts = new MsEdgeTTS({ connectionTimeoutMs: 7000, synthesisTimeoutMs: 8000 });
      await tts.setMetadata(selectedVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const escaped = text.replace(/[<>&"']/g, c => ({"<":"&lt;", ">":"&gt;", "&":"&amp;", '"':"&quot;", "'":"&apos;"})[c]);
      const { audioStream } = tts.toStream(escaped, { rate });
      const chunks = [];
      for await (const chunk of audioStream) chunks.push(chunk);
      const audio = Buffer.concat(chunks);
      if (!audio.length) throw new Error("Empty audio response");
      return audio;
    };
    let actualVoice = voice;
    const generate = async () => {
      try { return await synthesize(voice); }
      catch (error) {
        tts?.close();
        if (expired || voice !== 'zh-TW-YunJheNeural') throw error;
        actualVoice = 'zh-TW-HsiaoChenNeural';
        return synthesize(actualVoice);
      }
    };
    const audio = await Promise.race([
      generate(),
      new Promise((_, reject) => { timer = setTimeout(() => { expired = true; reject(new Error("TTS deadline exceeded")); }, 25000); })
    ]);
    res.set("Content-Type", "audio/mpeg");
    res.set("X-TTS-Voice", actualVoice);
    res.set("Access-Control-Expose-Headers", "X-TTS-Voice");
    res.set("Cache-Control", "public, max-age=86400");
    res.status(200).send(audio);
  } catch (error) {
    console.error("[TTS] synthesis failed:", error.message);
    res.status(503).send("語音服務暫時無法使用，請稍後重試。");
  } finally {
    clearTimeout(timer);
    tts?.close();
  }
});
