"use client";

import { useEffect, useRef, type RefObject } from "react";

const AT_END_PX = 48;

/**
 * Keeps a transcript at its end: always when `moment` changes (a new turn, a
 * send, a failure), and while a reply is being written only for a reader who
 * is already there, so scrolling up to read is not undone by the next words.
 */
export function useTranscriptScroll(
  transcriptRef: RefObject<HTMLDivElement | null>,
  moment: string,
  liveReply: string | null,
) {
  const lastHeight = useRef(0);

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript) return;
    transcript.scrollTop = transcript.scrollHeight;
    lastHeight.current = transcript.scrollHeight;
  }, [transcriptRef, moment]);

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript || liveReply === null) return;
    // Measured against the height before these words were added.
    const wasAtEnd =
      lastHeight.current - transcript.scrollTop - transcript.clientHeight <= AT_END_PX;
    lastHeight.current = transcript.scrollHeight;
    // Instant: a smooth scroll would still be under way when the next words
    // arrive, and read as the reader having scrolled up.
    if (wasAtEnd) transcript.scrollTo?.({ top: transcript.scrollHeight, behavior: "instant" });
  }, [transcriptRef, liveReply]);
}
