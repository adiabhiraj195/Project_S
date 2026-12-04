import { describe, expect, it } from "vitest";
import { buildCreationJobId } from "@story-engine/shared";
import {
  applyArtifactPatches,
  assertValidStageTransition,
  buildUniverseSummaryFromArtifacts,
  mergeCreativeBrief,
  validateApprovalGate,
  type CreationArtifactEntity,
  type CreationSessionEntity,
} from "../src/index.js";

function makeSession(overrides?: Partial<CreationSessionEntity>): CreationSessionEntity {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    userId: "22222222-2222-4222-8222-222222222222",
    universeId: null,
    storyArcId: null,
    episodeId: null,
    mode: "onboarding",
    status: "active",
    stage: "concept_review",
    title: "Test Story",
    briefSummary: {
      schemaVersion: 1,
      premise: "Storm watchers hear sunken bells.",
      genre: "Mystery",
      subgenres: [],
      tone: "Suspenseful",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      settingSummary: "",
      protagonistConcept: "",
      antagonistConcept: "",
      centralConflict: "",
      themes: [],
      requestedFormat: "audio_drama",
      requestedDurationMinutes: 7,
      targetEpisodeCount: 5,
      userConstraints: ["Keep audio-first pacing"],
      aiProposals: [],
      acceptedDecisions: [],
      delegatedDimensions: [],
      openQuestions: [],
    },
    activeArtifactId: "33333333-3333-4333-8333-333333333333",
    activeGenerationRunId: null,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeConceptArtifact(overrides?: Partial<CreationArtifactEntity>): CreationArtifactEntity {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    sessionId: "11111111-1111-4111-8111-111111111111",
    artifactType: "story_concept",
    status: "in_review",
    revision: 1,
    source: "ai",
    title: "Sunken Bells",
    content: {
      title: "Sunken Bells",
      logline: "Keepers decode impossible chimes from the reef.",
      premise: "Acoustic towers guard the strait until Tower Four awakens.",
      genre: "Speculative Mystery",
      subgenres: ["Audio Noir"],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: ["Gore"] },
      settingHook: "Volcanic lighthouse archipelago.",
      protagonistHook: "Chief Keeper Mara Vance.",
      centralConflict: "A phantom chime bends fleet compasses.",
      episode1Hook: "An echo from 10 years ago repeats on watch.",
      themes: ["Duty"],
      targetFormat: "audio_drama",
      targetDurationMinutes: 7,
    },
    changeSummary: "Initial draft",
    linkedEntityType: null,
    linkedEntityId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("creation domain rules: state machine & approvals", () => {
  it("enforces explicit valid stage transitions and blocks illegal skips", () => {
    expect(() => assertValidStageTransition("idea_capture", "concept_review")).not.toThrow();
    expect(() => assertValidStageTransition("concept_review", "universe_building")).not.toThrow();
    expect(() =>
      assertValidStageTransition("world_foundation_review", "character_review"),
    ).not.toThrow();
    expect(() => assertValidStageTransition("idea_capture", "completed")).toThrow();
    expect(() => assertValidStageTransition("concept_review", "episode_review")).toThrow();
  });

  it("blocks non-approval intents, paused sessions, stale revisions, and wrong owners at approval gates", () => {
    const session = makeSession();
    const artifact = makeConceptArtifact();

    expect(() =>
      validateApprovalGate({
        session,
        artifact,
        userId: session.userId,
        expectedRevision: 1,
        intent: "request_change",
      }),
    ).toThrow(/explicit approval/i);

    expect(() =>
      validateApprovalGate({
        session: makeSession({ status: "paused" }),
        artifact,
        userId: session.userId,
        expectedRevision: 1,
        intent: "approve",
      }),
    ).toThrow(/paused/i);

    expect(() =>
      validateApprovalGate({
        session,
        artifact,
        userId: session.userId,
        expectedRevision: 2,
        intent: "approve",
      }),
    ).toThrow(/mismatch/i);

    expect(() =>
      validateApprovalGate({
        session,
        artifact,
        userId: "99999999-9999-4999-8999-999999999999",
        expectedRevision: 1,
        intent: "approve",
      }),
    ).toThrow(/permission/i);

    const ok = validateApprovalGate({
      session,
      artifact,
      userId: session.userId,
      expectedRevision: 1,
      intent: "approve",
    });
    expect(ok.approvalKind).toBe("concept");
    expect(ok.nextStage).toBe("universe_building");
    expect(ok.triggersWorkflow).toBe("universe");
  });
});

describe("creation domain rules: brief merging & surgical patches", () => {
  it("merges creative brief without overwriting user-pinned decisions or losing constraints", () => {
    const base = mergeCreativeBrief(undefined, {
      premise: "Submerged city detectives",
      genre: "Sci-Fi Noir",
      addUserConstraints: ["No graphic violence"],
      addAcceptedDecisions: [
        {
          field: "genre",
          value: "Sci-Fi Noir",
          source: "user",
          decidedAt: "2026-12-04T00:00:00.000Z",
        },
      ],
      addDelegatedDimensions: ["protagonist"],
    });

    const next = mergeCreativeBrief(base, {
      genre: "Cozy Fantasy",
      tone: "Atmospheric",
      addAiProposals: ["Include brass bathyspheres"],
      addAcceptedDecisions: [
        {
          field: "genre",
          value: "Cozy Fantasy",
          source: "ai_accepted",
          decidedAt: "2026-12-04T00:01:00.000Z",
        },
      ],
    });

    expect(next.genre).toBe("Sci-Fi Noir");
    expect(next.tone).toBe("Atmospheric");
    expect(next.userConstraints).toEqual(["No graphic violence"]);
    expect(next.aiProposals).toEqual(["Include brass bathyspheres"]);
    expect(next.delegatedDimensions).toEqual(["protagonist"]);
  });

  it("applies targeted patches cleanly without corrupting unaffected fields or allowing unsafe paths", () => {
    const concept = makeConceptArtifact().content;
    const patched = applyArtifactPatches({
      artifactType: "story_concept",
      baseRevision: 1,
      currentContent: concept,
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "tone",
          value: "Dark claustrophobic suspense",
          reason: "Darker mood",
          affectedFields: ["tone"],
        },
      ],
    });
    expect(patched.content["tone"]).toBe("Dark claustrophobic suspense");
    expect(patched.content["title"]).toBe("Sunken Bells");
    expect(patched.content["premise"]).toBe(concept["premise"]);

    // Stale revision blocked
    expect(() =>
      applyArtifactPatches({
        artifactType: "story_concept",
        baseRevision: 1,
        currentContent: concept,
        patches: [
          {
            targetArtifactType: "story_concept",
            baseRevision: 2,
            operation: "replace_field",
            path: "tone",
            value: "Light",
            reason: "Stale",
            affectedFields: ["tone"],
          },
        ],
      }),
    ).toThrow(/baseRevision/i);

    // Prototype pollution blocked
    expect(() =>
      applyArtifactPatches({
        artifactType: "story_concept",
        baseRevision: 1,
        currentContent: concept,
        patches: [
          {
            targetArtifactType: "story_concept",
            baseRevision: 1,
            operation: "replace_field",
            path: "__proto__.polluted",
            value: "bad",
            reason: "bad",
            affectedFields: ["__proto__"],
          },
        ],
      }),
    ).toThrow(/Forbidden/);

    expect(() =>
      applyArtifactPatches({
        artifactType: "story_concept",
        baseRevision: 1,
        currentContent: concept,
        patches: [
          {
            targetArtifactType: "story_concept",
            baseRevision: 1,
            operation: "replace_field",
            path: "/__proto__/polluted",
            value: "bad",
            reason: "bad",
            affectedFields: ["__proto__"],
          },
        ],
      }),
    ).toThrow(/Forbidden/);
  });

  it("normalizes JSON Pointer, bracket, and wrapper-prefixed patch paths across artifact types", () => {
    const concept = makeConceptArtifact().content;
    const conceptPatched = applyArtifactPatches({
      artifactType: "story_concept",
      baseRevision: 1,
      currentContent: concept,
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "/premise",
          value: "Deep-sea acoustic archivists intercept signals from a sunken vault.",
          reason: "Updated premise via JSON Pointer path",
          affectedFields: ["/premise"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "/contentBoundaries/ageRating",
          value: "R",
          reason: "Adjusted rating",
          affectedFields: ["contentBoundaries.ageRating"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "append_item",
          path: "/themes/-",
          value: "Obsession",
          reason: "Added theme via JSON Patch append suffix",
          affectedFields: ["themes"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "artifactContent.episode1Hook",
          value: "A drowned pressure suit knocks on the glass gallery.",
          reason: "Unwrap context wrapper prefix",
          affectedFields: ["episode1Hook"],
        },
      ],
    });
    expect(conceptPatched.content["premise"]).toBe(
      "Deep-sea acoustic archivists intercept signals from a sunken vault.",
    );
    expect((conceptPatched.content["contentBoundaries"] as { ageRating: string }).ageRating).toBe(
      "R",
    );
    expect(conceptPatched.content["themes"]).toEqual(["Duty", "Obsession"]);
    expect(conceptPatched.content["episode1Hook"]).toBe(
      "A drowned pressure suit knocks on the glass gallery.",
    );

    const cast = {
      characters: [
        {
          id: "c1",
          name: "Mara Vance",
          aliases: [],
          role: "Chief Keeper",
          profile: {
            personalityTraits: ["Observant"],
            motivations: [],
            goals: [],
            fears: [],
            weaknessesAndLimitations: [],
            skillsAndAbilities: [],
            secrets: [],
            valuesAndBeliefs: [],
          },
          voiceProfile: { voiceDescription: "Clear alto" },
          currentState: {
            locationId: null,
            physicalCondition: "healthy",
            emotionalState: "alert",
            possessions: [],
            injuries: [],
            activeGoals: [],
          },
          status: "active",
          version: 1,
        },
      ],
    };

    const castPatched = applyArtifactPatches({
      artifactType: "character_collection",
      baseRevision: 1,
      currentContent: cast,
      patches: [
        {
          targetArtifactType: "character_collection",
          baseRevision: 1,
          operation: "update_item",
          path: "/characters/0",
          value: { role: "Reluctant Chief Inspector" },
          reason: "Element-targeted update_item via JSON Pointer",
          affectedFields: ["characters"],
        },
        {
          targetArtifactType: "character_collection",
          baseRevision: 1,
          operation: "replace_field",
          path: "characters[0].voiceProfile.pitch",
          value: "Low",
          reason: "Bracket array indexing",
          affectedFields: ["characters"],
        },
      ],
    });
    const updatedChars = castPatched.content["characters"] as Array<{
      role: string;
      voiceProfile: { pitch?: string };
    }>;
    expect(updatedChars[0]?.role).toBe("Reluctant Chief Inspector");
    expect(updatedChars[0]?.voiceProfile.pitch).toBe("Low");
  });

  it("derives UniverseSummary dynamically and builds deterministic BullMQ-safe creation jobIds", () => {
    const summary = buildUniverseSummaryFromArtifacts({
      worldFoundation: {
        name: "Tideglass",
        description: "Mist islands",
        premise: "Signal keepers",
        genre: "Mystery",
        subgenres: [],
        tone: "Suspenseful",
        emotionalPalette: ["mysterious"],
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: [] },
        worldOverview: "Seven towers.",
        geographySummary: "Basalt cliffs.",
        historyAndTimeline: { summary: "Two centuries.", eras: [] },
        societyAndCulture: "Bell shifts.",
        factions: [],
        powerOrTechSystems: { overview: "Optics", limitations: [], costs: [] },
        centralConflicts: ["Phantom signal"],
        centralMysteries: [],
        worldRules: [
          {
            id: "r1",
            title: "Glass Limit",
            description: "Resonators crack.",
            category: "Tech",
            constraintType: "limited",
            severity: "hard",
            examples: [],
            isCanonical: false,
            version: 1,
          },
        ],
        locations: [
          {
            id: "l1",
            name: "North Spire",
            description: "Tower.",
            region: "North",
            attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: [] },
            status: "active",
            version: 1,
          },
        ],
      },
      characterCollection: {
        characters: [
          {
            id: "c1",
            name: "Mara Vance",
            aliases: [],
            role: "Chief Keeper",
            profile: {
              personalityTraits: ["Precise"],
              motivations: [],
              goals: [],
              fears: [],
              weaknessesAndLimitations: [],
              skillsAndAbilities: [],
              secrets: [],
              valuesAndBeliefs: [],
            },
            voiceProfile: { voiceDescription: "Clear alto" },
            currentState: {
              locationId: null,
              physicalCondition: "healthy",
              emotionalState: "alert",
              possessions: [],
              injuries: [],
              activeGoals: [],
            },
            status: "active",
            version: 1,
          },
        ],
      },
    });
    expect(summary.ruleCount).toBe(1);
    expect(summary.locationCount).toBe(1);
    expect(summary.characterCount).toBe(1);
    expect(buildCreationJobId("s1", "m1")).toBe("creation-s1-m1");
  });
});
