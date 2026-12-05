declare module 'mux.js' {
  export interface MuxTransmuxerSegment {
    initSegment: Uint8Array;
    data: Uint8Array;
    type?: string;
  }

  export interface MuxTransmuxerOptions {
    keepOriginalTimestamps?: boolean;
    remux?: boolean;
  }

  export class Transmuxer {
    constructor(options?: MuxTransmuxerOptions);
    on(event: 'data', cb: (segment: MuxTransmuxerSegment) => void): void;
    on(event: 'done', cb: () => void): void;
    push(data: Uint8Array): void;
    flush(): void;
    off(event: string, cb?: (...args: unknown[]) => void): void;
  }

  const muxjs: {
    mp4: {
      Transmuxer: typeof Transmuxer;
    };
  };

  export default muxjs;
}
