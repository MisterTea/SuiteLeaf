import type { DocumentScanProgress, DocumentScanStatus } from "@suiteleaf/core";

/** Tracks explicit scans independently of any window or page. */
export class DocumentScan {
  status: DocumentScanStatus | null = null;
  private job?: Promise<void>;
  private stopReporting?: () => void;

  constructor(private publish: (status: DocumentScanStatus | null) => void) {}

  reset() {
    this.stopReporting?.();
    this.stopReporting = undefined;
    this.job = undefined;
    if (this.status) this.update(null);
  }

  start(directory: string, scan: (report: (progress: DocumentScanProgress) => void) => Promise<void>) {
    if (this.job && this.status?.directory === directory) return this.job;
    this.reset();
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => clearTimeout(timer);
    this.stopReporting = stop;
    this.update({ directory, progress: { files: 0, folders: 0 } });
    const report = (progress: DocumentScanProgress) => {
      if (this.stopReporting !== stop) return;
      stop();
      const send = () => {
        last = Date.now();
        this.update({ directory, progress });
      };
      const immediate = progress.total != null &&
        (progress.files === 0 || progress.files === progress.total);
      const delay = 80 - (Date.now() - last);
      if (immediate || delay <= 0) send();
      else {
        timer = setTimeout(send, delay);
        timer.unref();
      }
    };
    const finish = (error?: string) => {
      if (this.stopReporting !== stop) return;
      stop();
      this.stopReporting = undefined;
      this.job = undefined;
      this.update({ directory, progress: null, error });
    };
    this.job = scan(report).then(
      () => finish(),
      (error: unknown) => {
        finish(error instanceof Error ? error.message : String(error));
        throw error;
      },
    );
    return this.job;
  }

  private update(status: DocumentScanStatus | null) {
    this.status = status;
    this.publish(status);
  }
}
