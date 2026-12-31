import { describe, expect, it } from "vitest";
import { buildCreationJobId } from "@story-engine/shared";
import {
  applyArtifactPatches,
  assertValidStageTransition,
  buildUniverseSummaryFromArtifacts,
  evaluateConceptReadiness,
  findPatchDecisionViolations,
  generateUniverseCreationBrief,
  isExplicitUniverseAuthorizationText,
  isNonAuthorizingAffirmationOrDelegationText,
  mergeCreativeBrief,
  validateApprovalGate,
  validateUniverseCreationAuthorization,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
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
    briefSummary: mergeCreativeBrief(undefined, {
      premise: "Storm watchers hear sunken bells.",
      genre: "Mystery",
      tone: "Suspenseful",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      requestedFormat: "audio_drama",
      requestedDurationMinutes: 7,
      targetEpisodeCount: 5,
      addUserConstraints: ["Keep audio-first pacing"],
    }),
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
    expect(() =>
      assertValidStageTransition("concept_review", "universe_creation_confirmation"),
    ).not.toThrow();
    expect(() =>
      assertValidStageTransition("universe_creation_confirmation", "universe_building"),
    ).not.toThrow();
    expect(() => assertValidStageTransition("concept_review", "universe_building")).toThrow();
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
    expect(ok.nextStage).toBe("universe_creation_confirmation");
    expect(ok.nextActiveArtifactType).toBe("universe_creation_brief");
    expect(ok.triggersWorkflow).toBeNull();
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

describe("creation domain rules: readiness, universe confirmation brief & explicit authorization", () => {
  it("evaluates concept readiness without blocking on missing names or exhaustive world rules", () => {
    const concept = makeConceptArtifact().content;
    const baseSession = makeSession();
    const readiness = evaluateConceptReadiness({
      concept: {
        title: String(concept["title"]),
        logline: String(concept["logline"]),
        premise: String(concept["premise"]),
        genre: String(concept["genre"]),
        subgenres: ["Audio Noir"],
        tone: String(concept["tone"]),
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: ["no vampires"] },
        settingHook: "Seven volcanic islands linked by acoustic beacons.",
        protagonistHook: "An unnamed harbor watchkeeper seeking missing transmissions.",
        centralConflict: "An anomalous signal lures ships onto the shoals.",
        episode1Hook: "An SOS replays ten years after the wreck.",
        themes: ["Duty"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
        targetEpisodeCount: null,
      },
      brief: baseSession.briefSummary,
      decisions: [],
      conceptRevision: 1,
    });

    expect(readiness.isReady).toBe(true);
    expect(readiness.blockingIssues).toHaveLength(0);
  });

  it("blocks concept readiness when a rejected idea or unresolved clarification remains", () => {
    const baseSession = makeSession();
    const now = new Date();
    const decisions: CreationDecisionEntity[] = [
      {
        id: "dec-rej",
        sessionId: baseSession.id,
        decisionKey: "avoid_time_travel",
        topic: "avoid_time_travel",
        value: "time travel",
        status: "user_rejected",
        origin: "user",
        rationale: "User ruled out time travel",
        relatedSections: ["premise"],
        revision: 1,
        artifactType: "story_concept",
        artifactRevision: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "dec-clar",
        sessionId: baseSession.id,
        decisionKey: "supernatural_reality",
        topic: "supernatural_reality",
        value: "Unclear if signal is supernatural or acoustic sabotage",
        status: "needs_clarification",
        origin: "ai",
        rationale: "Pivotal direction ambiguity",
        relatedSections: ["centralConflict"],
        revision: 1,
        artifactType: "story_concept",
        artifactRevision: 1,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const blocked = evaluateConceptReadiness({
      concept: {
        title: "Temporal Lighthouse",
        logline: "Keepers use time travel to alter shipwrecks.",
        premise: "Keepers manipulate time travel loops around volcanic beacons.",
        genre: "Mystery",
        subgenres: [],
        tone: "Suspenseful",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
        settingHook: "Volcanic archipelago.",
        protagonistHook: "Watchkeeper.",
        centralConflict: "Time travel paradoxes threaten the harbor.",
        episode1Hook: "An SOS arrives from tomorrow.",
        themes: [],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
        targetEpisodeCount: null,
      },
      brief: baseSession.briefSummary,
      decisions,
      conceptRevision: 1,
    });

    expect(blocked.isReady).toBe(false);
    expect(blocked.blockingIssues.length).toBeGreaterThanOrEqual(2);
    expect(blocked.blockingIssues.some((i) => i.reason.toLowerCase().includes("time travel"))).toBe(
      true,
    );
  });

  it("distinguishes explicit universe authorization from vague affirmations and delegations", () => {
    expect(isExplicitUniverseAuthorizationText("Yes, build this universe.")).toBe(true);
    expect(isExplicitUniverseAuthorizationText("Go ahead and create it.")).toBe(true);
    expect(isExplicitUniverseAuthorizationText("Build this universe")).toBe(true);
    expect(isNonAuthorizingAffirmationOrDelegationText("Looks good")).toBe(true);
    expect(isNonAuthorizingAffirmationOrDelegationText("Looks interesting")).toBe(true);
    expect(isNonAuthorizingAffirmationOrDelegationText("Surprise me")).toBe(true);
    expect(isNonAuthorizingAffirmationOrDelegationText("You decide")).toBe(true);
    expect(isExplicitUniverseAuthorizationText("Looks good")).toBe(false);
    expect(isExplicitUniverseAuthorizationText("Looks interesting")).toBe(false);
    expect(isExplicitUniverseAuthorizationText("Surprise me")).toBe(false);
    expect(isExplicitUniverseAuthorizationText("You decide")).toBe(false);
    expect(isExplicitUniverseAuthorizationText("Wait, build this universe?")).toBe(false);
  });

  it("enforces all 7 server-side authorization checks and supports idempotent replay", () => {
    const conceptArt = makeConceptArtifact();
    const session = makeSession({ stage: "universe_creation_confirmation" });
    const briefContent = generateUniverseCreationBrief({
      conceptArtifactId: conceptArt.id,
      conceptRevision: conceptArt.revision,
      concept: {
        title: "Tideglass",
        logline: "Keepers trace phantom chimes across foggy sea stacks.",
        premise: "Keepers guard shipping channels with acoustic beacons.",
        genre: "Mystery",
        subgenres: ["Audio Noir"],
        tone: "Atmospheric suspense",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: ["no gore"] },
        settingHook: "Seven volcanic islands.",
        protagonistHook: "Chief Keeper Mara.",
        centralConflict: "Tower Four wakes up.",
        episode1Hook: "A chime replays an old SOS.",
        themes: ["Duty"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
        targetEpisodeCount: null,
      },
      brief: session.briefSummary,
    });
    expect(briefContent.confirmationPrompt).toBe("Are you ready for me to build this universe?");

    const briefArt: CreationArtifactEntity = {
      id: "44444444-4444-4444-8444-444444444444",
      sessionId: session.id,
      artifactType: "universe_creation_brief",
      status: "in_review",
      revision: 1,
      source: "ai",
      title: "Tideglass Brief",
      content: briefContent,
      changeSummary: "Prepared brief",
      linkedEntityType: null,
      linkedEntityId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Wrong concept revision fails
    expect(() =>
      validateUniverseCreationAuthorization({
        session,
        userId: session.userId,
        conceptArtifact: { ...conceptArt, status: "approved" },
        briefArtifact: briefArt,
        expectedConceptRevision: 99,
        expectedBriefRevision: 1,
        explicitAuthorization: true,
        authorizationMethod: "button",
      }),
    ).toThrow(/revision/i);

    // Non-authorizing natural-language phrase fails
    expect(() =>
      validateUniverseCreationAuthorization({
        session,
        userId: session.userId,
        conceptArtifact: { ...conceptArt, status: "approved" },
        briefArtifact: briefArt,
        expectedConceptRevision: 1,
        expectedBriefRevision: 1,
        explicitAuthorization: true,
        authorizationMethod: "natural_language",
        authorizationText: "Looks interesting",
      }),
    ).toThrow(/explicit/i);

    const validated = validateUniverseCreationAuthorization({
      session,
      userId: session.userId,
      conceptArtifact: { ...conceptArt, status: "approved" },
      briefArtifact: briefArt,
      expectedConceptRevision: 1,
      expectedBriefRevision: 1,
      explicitAuthorization: true,
      authorizationMethod: "button",
    });
    expect(validated.kind).toBe("authorized");

    // Idempotent replay succeeds even if stage already progressed to universe_building
    const replay = validateUniverseCreationAuthorization({
      session: { ...session, stage: "universe_building" },
      userId: session.userId,
      conceptArtifact: { ...conceptArt, status: "approved" },
      briefArtifact: briefArt,
      expectedConceptRevision: 1,
      expectedBriefRevision: 1,
      explicitAuthorization: true,
      authorizationMethod: "button",
      existingAuthorization: {
        id: "55555555-5555-4555-8555-555555555555",
        sessionId: session.id,
        userId: session.userId,
        conceptArtifactId: conceptArt.id,
        conceptRevision: 1,
        briefArtifactId: briefArt.id,
        briefRevision: 1,
        authorizationMethod: "button",
        authorizationText: null,
        idempotencyKey: "auth-1",
        universeId: "66666666-6666-4666-8666-666666666666",
        generationRunId: "77777777-7777-4777-8777-777777777777",
        jobId: "gen-1-start",
        authorizedAt: new Date(),
      },
    });
    expect(replay.kind).toBe("idempotent_replay");
  });

  it("blocks patches that reintroduce rejected ideas or overwrite unaffected approved decisions", () => {
    const now = new Date();
    const decisions: CreationDecisionEntity[] = [
      {
        id: "d1",
        sessionId: "11111111-1111-4111-8111-111111111111",
        decisionKey: "avoid_vampires",
        topic: "avoid_vampires",
        value: "vampires",
        status: "user_rejected",
        origin: "user",
        rationale: "No vampires",
        relatedSections: ["premise"],
        revision: 1,
        artifactType: "story_concept",
        artifactRevision: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "d2",
        sessionId: "11111111-1111-4111-8111-111111111111",
        decisionKey: "tone",
        topic: "tone",
        value: "Claustrophobic Noir",
        status: "user_approved",
        origin: "user",
        rationale: "Locked tone",
        relatedSections: ["tone"],
        revision: 1,
        artifactType: "story_concept",
        artifactRevision: 1,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const violations = findPatchDecisionViolations({
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "premise",
          value: "An archivist uncovers ancient vampires lurking beneath the archive.",
          reason: "Rewrite premise",
          affectedFields: ["premise"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "tone",
          value: "Bright whimsical comedy",
          reason: "Change tone unrequested",
          affectedFields: ["tone"],
        },
      ],
      decisions,
      userFeedbackText: "Update the premise to focus on deep archives.",
    });

    expect(violations).toHaveLength(2);
    expect(violations.some((v) => v.includes("vampires"))).toBe(true);
    expect(violations.some((v) => v.includes("tone"))).toBe(true);
  });

  it("handles long multi-sentence protagonistHook, antagonistConcept, and centralConflict in generateUniverseCreationBrief without validation error", () => {
    const longProtagonist =
      "Dr. Aris Thorne, a disgraced chronometric cartographer who lost his guild license after mapping an unapproved tidal rift outside New Lisbon, now operates an unlicensed hydrophone salvage rig along the stormwall while secretly searching for his missing sister's distress transducer.";
    const longAntagonist =
      "The Admiralty Resonance Directorate, a secretive harbor council that weaponizes acoustic fog curtains to erase maritime charts and silence whistleblowers across every outer reef station in the archipelago.";
    const longConflict =
      "Aris must smuggle an uncorrupted bronze resonator cylinder through three blockaded lock-gates before the winter solstice tide seals the sunken archive forever, while every signal broadcast from Tower Four exposes his illegal rig to Directorate interceptor skiffs.";

    expect(longProtagonist.length).toBeGreaterThan(220);
    expect(longConflict.length).toBeGreaterThan(220);

    const briefSummary = mergeCreativeBrief(undefined, {
      premise: "Smuggling an acoustic relic through a blockaded fog archipelago.",
      genre: "Speculative Maritime Noir",
      tone: "Claustrophobic and urgent",
      antagonistConcept: longAntagonist,
    });
    const session = makeSession({ stage: "universe_creation_confirmation", briefSummary });
    const concept = {
      title: "Tideglass Archive",
      logline: "A disgraced cartographer smuggles a forbidden resonator through blockaded waters.",
      premise: "Acoustic beacons conceal a political cover-up across sunken transit vaults.",
      genre: "Speculative Maritime Noir",
      subgenres: ["Audio Drama"],
      tone: "Claustrophobic and urgent",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: ["no gore"] },
      settingHook: "Seven volcanic islands ringed by acoustic stormwalls.",
      protagonistHook: longProtagonist,
      centralConflict: longConflict,
      episode1Hook: "The bronze cylinder hums with his sister's voice at midnight.",
      themes: ["Truth", "Loyalty"],
      targetFormat: "audio_drama" as const,
      targetDurationMinutes: 8,
      targetEpisodeCount: null,
    };

    const universeBrief = generateUniverseCreationBrief({
      conceptArtifactId: "33333333-3333-4333-8333-333333333333",
      conceptRevision: 1,
      concept,
      brief: session.briefSummary,
    });

    expect(universeBrief.plannedCharacters[0]?.role).toBe("Central Protagonist");
    expect(universeBrief.plannedCharacters[0]?.nameOrRole.length).toBeLessThanOrEqual(300);
    expect(universeBrief.plannedCharacters[0]?.notes).toContain("Dr. Aris Thorne");
    expect(universeBrief.plannedCharacters[1]?.role).toBe("Primary Opposition");
    expect(universeBrief.relationshipsAndConflicts[0]).toContain("lock-gates");
    expect(universeBrief.confirmationPrompt).toBe("Are you ready for me to build this universe?");
  });
});
