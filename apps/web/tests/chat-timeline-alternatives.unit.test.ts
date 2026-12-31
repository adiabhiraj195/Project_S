import * as React from "react";
(globalThis as Record<string, unknown>).React = React;
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AlternativeSet, CreationMessageDto } from "../src/lib/types";

const { ChatTimeline } = await import("../src/components/studio/ChatTimeline");

function makeAltMessage(altSet: AlternativeSet): CreationMessageDto {
  return {
    id: randomUUID(),
    sessionId: altSet.sessionId,
    role: "assistant",
    messageType: "text",
    content: "Here are three distinct directions to explore:",
    structuredPayload: {
      alternativeSet: altSet,
      explorationOnly: true,
    },
    clientMessageId: null,
    createdAt: "2026-12-07T12:00:00.000Z",
  };
}

function makeAlternativeSet(overrides: Partial<AlternativeSet> = {}): AlternativeSet {
  const sessionId = randomUUID();
  return {
    id: "altset-1",
    sessionId,
    baseArtifactId: randomUUID(),
    baseRevision: 1,
    targetSection: "protagonistHook",
    focusArea: "protagonistHook",
    status: "presented",
    alternatives: [
      {
        id: "alt_whistleblower",
        title: "Reluctant Whistleblower",
        description: "She is a junior auditor coerced into signing fake cargo forms.",
        narrativeEffect: "Shifts conflict from external clue chase to moral survival.",
        tradeoffs: ["Raises legal pressure early."],
      },
      {
        id: "alt_insider_rival",
        title: "Rival Harbor Inspector",
        description: "She secretly suspects her own estranged mentor built the smuggling ring.",
        narrativeEffect: "Deepens betrayal tension in Episode 1.",
        tradeoffs: ["Requires early backstory scenes."],
      },
    ],
    createdAt: "2026-12-07T12:00:00.000Z",
    ...overrides,
  };
}

describe("ChatTimeline AlternativeSet rendering & state lifecycle", () => {
  it("renders selectable cards with stable IDs and Select an Option state on active concept revision", () => {
    const altSet = makeAlternativeSet({ status: "presented", baseRevision: 1 });
    const html = renderToStaticMarkup(
      createElement(ChatTimeline, {
        messages: [makeAltMessage(altSet)],
        stage: "concept_review",
        progress: null,
        awaitingAssistant: false,
        alternativeSets: [altSet],
        currentConceptRevision: 1,
        onSelectStarter: async () => {},
        onRetry: async () => {},
      }),
    );

    expect(html).toContain('data-alternative-set-id="altset-1"');
    expect(html).toContain('data-alternative-id="alt_whistleblower"');
    expect(html).toContain('data-alternative-id="alt_insider_rival"');
    expect(html).toContain("Select an Option");
    expect(html).toContain('aria-label="Apply option Reluctant Whistleblower"');
    expect(html).toContain("Apply Option");
    expect(html).not.toContain('disabled=""');
  });

  it("renders Applying loading state and Applied / Not Selected completed states cleanly", () => {
    const applyingSet = makeAlternativeSet({ status: "presented", baseRevision: 1 });
    const applyingHtml = renderToStaticMarkup(
      createElement(ChatTimeline, {
        messages: [makeAltMessage(applyingSet)],
        stage: "concept_review",
        progress: null,
        awaitingAssistant: true,
        alternativeSets: [applyingSet],
        currentConceptRevision: 1,
        applyingAlternativeKey: "altset-1:alt_whistleblower",
        onSelectStarter: async () => {},
        onRetry: async () => {},
      }),
    );
    expect(applyingHtml).toContain("Applying...");

    const appliedSet = makeAlternativeSet({
      status: "selected",
      selectedAlternativeId: "alt_whistleblower",
      appliedRevision: 2,
      baseRevision: 1,
    });
    const appliedHtml = renderToStaticMarkup(
      createElement(ChatTimeline, {
        messages: [makeAltMessage(appliedSet)],
        stage: "concept_review",
        progress: null,
        awaitingAssistant: false,
        alternativeSets: [appliedSet],
        currentConceptRevision: 2,
        onSelectStarter: async () => {},
        onRetry: async () => {},
      }),
    );
    expect(appliedHtml).toContain("Applied");
    expect(appliedHtml).toContain("Not Selected");
  });

  it("marks old alternative sets Expired when concept revision moved forward independently", () => {
    const staleSet = makeAlternativeSet({ status: "presented", baseRevision: 1 });
    const html = renderToStaticMarkup(
      createElement(ChatTimeline, {
        messages: [makeAltMessage(staleSet)],
        stage: "concept_review",
        progress: null,
        awaitingAssistant: false,
        alternativeSets: [staleSet],
        currentConceptRevision: 3,
        onSelectStarter: async () => {},
        onRetry: async () => {},
      }),
    );
    expect(html).toContain("Expired");
    expect(html).toContain("disabled");
  });
});
