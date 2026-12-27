// What the server, the agents' tools and the web page agree on.

export type Kind = "image" | "video" | "html";

export type Status = "approved" | "rejected";

export interface Verdict {
  status: Status;
  /** Empty when the reviewer left none. */
  comment: string;
  at: string;
}

/** One file of evidence on a node. */
export interface Item {
  id: string;
  /** Its file name as uploaded. Uploading the same name again replaces it. */
  name: string;
  kind: Kind;
  mime: string;
  size: number;
  caption: string;
  uploaded_at: string;
  /** The agent run that uploaded it, if one did. */
  run_id: string | null;
  /** Null until reviewed. */
  verdict: Verdict | null;
  /** True once an agent hides it from the review. Its file, verdict and comment stay. */
  hidden?: boolean;
  /** Where a video starts playing, in seconds. Left out when it plays from the beginning. */
  start?: number;
}

/** The files up for review: those not hidden. */
export const visible = (items: Item[]): Item[] => items.filter((item) => !item.hidden);

/** A file sent whole as `data`, or sent earlier in parts as `upload` (see `PartRequest`). */
export type UploadRequest = { name: string; caption?: string; start?: number } & ({ data: string } | { upload: string });

/** One part of a file too big for one request. Leave `upload` out of the first; send the ID it answers with on the rest. */
export interface PartRequest {
  upload?: string;
  /** This part's bytes, base64. */
  data: string;
}

export interface PartResponse {
  upload: string;
  /** The bytes received so far. */
  size: number;
}

/** When the reviewer last marked the node's evidence viewed. Null if they never have. */
export interface Viewed {
  viewed_at: string | null;
}

/** Whether any file not hidden came after the node's evidence was last marked viewed. True if it never was. */
export function hasNew(items: Item[], viewedAt: string | null): boolean {
  return viewedAt === null || visible(items).some((item) => item.uploaded_at > viewedAt);
}

export interface HideRequest {
  /** Hides the files whose names start with this. */
  prefix: string;
}

export interface StartRequest {
  /** Seconds into the video. 0 plays it from the beginning. */
  start: number;
}

export interface VerdictRequest {
  /** Null clears the verdict. */
  status: Status | null;
  comment?: string;
}

const MB = 1024 * 1024;

/** The largest file of each kind. */
export const MAX_BYTES: Record<Kind, number> = { image: 10 * MB, html: 10 * MB, video: 50 * MB };

/** The largest file there is, of any kind. */
export const MAX_ANY = Math.max(...Object.values(MAX_BYTES));

/** The most bytes one request sends. AOP caps request bodies at 16 MB, and base64 adds a third. */
export const PART_BYTES = 8 * MB;

/** "10 MB", for messages. */
export const mb = (bytes: number) => `${bytes / MB} MB`;

/** Each file type taken, by extension. */
export const TYPES: Record<string, { kind: Kind; mime: string }> = {
  png: { kind: "image", mime: "image/png" },
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  gif: { kind: "image", mime: "image/gif" },
  webp: { kind: "image", mime: "image/webp" },
  svg: { kind: "image", mime: "image/svg+xml" },
  mp4: { kind: "video", mime: "video/mp4" },
  webm: { kind: "video", mime: "video/webm" },
  html: { kind: "html", mime: "text/html; charset=utf-8" },
  htm: { kind: "html", mime: "text/html; charset=utf-8" },
};

/** The type of a file called `name`, or null if it isn't one taken. */
export function typeOf(name: string): { kind: Kind; mime: string } | null {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? null : (TYPES[name.slice(dot + 1).toLowerCase()] ?? null);
}

/** Where the extension's routes are, below the API's prefix. */
export const BASE = "/ext/pr-evidence";

/** The message "Post review" sends: one line per reviewed file, leaving out hidden ones. */
export function reviewText(items: Item[]): string {
  const shown = visible(items);
  const reviewed = shown.filter((item) => item.verdict !== null);
  const lines = reviewed.map((item) => {
    const { status, comment } = item.verdict!;
    return `- **${item.name}**: ${status}${comment ? `. ${comment}` : ""}`;
  });
  const waiting = shown.length - reviewed.length;
  return ["Evidence review:", ...lines, ...(waiting > 0 ? [`- ${waiting} not reviewed`] : [])].join("\n");
}
