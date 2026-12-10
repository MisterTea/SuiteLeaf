import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Output, WebMOutputFormat } from "mediabunny";

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const response = await fetch(event.data);
    if (!response.ok) throw new Error("Could not read the video.");
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await response.blob()) });
    try {
      const target = new BufferTarget();
      const conversion = await Conversion.init({
        input,
        output: new Output({ format: new WebMOutputFormat(), target }),
        tracks: "primary",
        video: { codec: "vp8", hardwareAcceleration: "prefer-software" },
        audio: { codec: "opus" },
      });
      if (!conversion.isValid || conversion.discardedTracks.length) {
        throw new Error("The video could not be converted with its audio.");
      }
      await conversion.execute();
      if (!target.buffer?.byteLength) throw new Error("The converted video is empty.");
      self.postMessage(new Blob([target.buffer], { type: "video/webm" }));
    } finally {
      input.dispose();
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
