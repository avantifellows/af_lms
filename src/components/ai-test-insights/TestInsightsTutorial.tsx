"use client";

// "Watch the 2-min tutorial" on the Test Insights Tab: opens the walkthrough
// video (anonymised Demo Student data, shipped in public/) in a dialog.
import { useId, useState } from "react";

import { Button, Modal } from "@/components/ui";

export const TUTORIAL_VIDEO_SRC = "/test-insights/tutorial.mp4";
const TUTORIAL_POSTER_SRC = "/test-insights/tutorial-poster.jpg";

export default function TestInsightsTutorial() {
  const [open, setOpen] = useState(false);
  const titleId = useId();

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <span aria-hidden="true">▶</span> Watch the 2-min tutorial
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} aria-labelledby={titleId} className="max-w-4xl p-4">
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-base font-bold text-text-primary">
            Test Insights: 2-min tutorial
          </h2>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
        <video
          src={TUTORIAL_VIDEO_SRC}
          poster={TUTORIAL_POSTER_SRC}
          controls
          autoPlay
          playsInline
          preload="metadata"
          className="w-full rounded-md bg-black"
        >
          Your browser can&apos;t play this video.
        </video>
      </Modal>
    </>
  );
}
