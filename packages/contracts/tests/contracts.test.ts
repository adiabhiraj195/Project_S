import { describe, expect, it } from "vitest";
import {
  arcCreationInputSchema,
  artifactPatchSchema,
  authorizeUniverseCreationRequestSchema,
  characterCollectionArtifactSchema,
  characterRelationshipSchema,
  conceptReadinessEvaluationSchema,
  continuityReportSchema,
  createCreationSessionRequestSchema,
  createRelationshipRequestSchema,
  creationArtifactTypeSchema,
  creationProgressEventSchema,
  creationStageSchema,
  creativeBriefSchema,
  creativeDecisionSchema,
  creativeStateAssessmentSchema,
  episodeGenerationRequestSchema,
  generationJobPayloadSchema,
  patchCreationArtifactRequestSchema,
  proposedMemoryChangeSchema,
  qualityEvaluationSchema,
  registerRequestSchema,
  reviewActionRequestSchema,
  sessionCreativeStateSchema,
  storyArcPlanSchema,
  storyConceptArtifactSchema,
  structuredEpisodeSchema,
  universeBibleSchema,
  universeCreationBriefArtifactSchema,
  universeCreationInputSchema,
  userIntentSchema,
} from "../src/index.js";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const SAMPLE_UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("contracts: auth & universe", () => {
  it("validates registration input and rejects short password", () => {
    const valid = registerRequestSchema.safeParse({
      email: "Creator@Example.COM",
      password: "strong-password-123",
      displayName: "Mira Vance",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("creator@example.com");
    }

    const invalid = registerRequestSchema.safeParse({
      email: "not-an-email",
      password: "short",
      displayName: "",
    });
    expect(invalid.success).toBe(false);
  });

  it("validates universe creation input and full universe bible", () => {
    const input = universeCreationInputSchema.safeParse({
      concept: "A subterranean railway network powered by resonant crystals.",
      genre: "Speculative Mystery",
      subgenres: ["Audio Noir", "Gaslamp"],
      tone: "Atmospheric and tense",
      targetAudience: "Adult",
      contentBoundaries: {
        ageRating: "TV-14",
        exclusions: ["Graphic gore"],
      },
    });
    expect(input.success).toBe(true);

    const bible = universeBibleSchema.safeParse({
      schemaVersion: 1,
      name: "The Echo Line",
      description: "Subterranean railway mystery world.",
      premise: "Signals carry memories across abandoned stations.",
      genre: "Speculative Mystery",
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: [] },
      worldOverview: "A vast buried transit lattice beneath a flooded coast.",
      geographySummary: "Seven concentric rail rings.",
      historyAndTimeline: {
        summary: "Built a century ago before the Great Silence.",
        eras: [
          {
            id: "era_001",
            eraName: "The Excavation",
            timeframe: "Year 0-40",
            summary: "Construction of the rings.",
            keyEvents: ["First crystal resonance discovered"],
          },
        ],
      },
      societyAndCulture: "Guild dispatchers govern station lighting and rations.",
      factions: [
        {
          id: "fac_001",
          name: "Signal Guild",
          description: "Custodians of the telegraph switches.",
          goals: ["Maintain schedule order"],
        },
      ],
      powerOrTechSystems: {
        name: "Acoustic Resonance",
        overview: "Crystals store and replay sound waves under pressure.",
        limitations: ["Shatters when over-amplified"],
        costs: ["Listener tinnitus and memory bleed"],
      },
      centralConflicts: ["The outer stations are disappearing off the timetable."],
      worldRules: [
        {
          id: "rule_001",
          title: "Crystal Feedback Limit",
          description: "Continuous playback beyond ten minutes fractures the crystal.",
          category: "Technology",
          constraintType: "limited",
          severity: "hard",
          examples: ["Station 4 relay cracked during the winter flood."],
        },
      ],
      locations: [
        {
          id: "loc_001",
          name: "Station Nine",
          description: "Flooded junction lit by amber lanterns.",
          region: "Middle Ring",
        },
      ],
      characters: [
        {
          id: "char_001",
          name: "Mira Hale",
          role: "Night Dispatcher",
          profile: {
            personalityTraits: ["Observant", "Guarded"],
            motivations: ["Find her missing brother"],
          },
          voiceProfile: {
            voiceDescription: "Measured, calm contralto with crisp diction.",
          },
        },
      ],
      relationships: [],
    });
    expect(bible.success).toBe(true);
  });

  it("rejects self-referencing relationship requests", () => {
    const res = createRelationshipRequestSchema.safeParse({
      sourceCharacterId: "char_001",
      targetCharacterId: "char_001",
      relationshipType: "rival",
      description: "Cannot relate to self",
      currentState: {
        trustLevel: "neutral",
        status: "active",
        summary: "Invalid",
      },
    });
    expect(res.success).toBe(false);

    const valid = characterRelationshipSchema.safeParse({
      id: "rel_001",
      sourceCharacterId: "char_001",
      targetCharacterId: "char_002",
      scopeType: "UNIVERSE",
      relationshipType: "estranged siblings",
      description: "Separated during the flooding of Station Four.",
      isSymmetric: true,
      currentState: {
        trustLevel: "cautious",
        status: "estranged",
        summary: "Haven't spoken in four years.",
        tensions: ["Unresolved disappearance"],
      },
    });
    expect(valid.success).toBe(true);
  });
});

describe("contracts: story arc & roadmap", () => {
  it("validates flexible phases and roadmap items", () => {
    const arcInput = arcCreationInputSchema.safeParse({
      universeId: SAMPLE_UUID_1,
      concept: "Tracing the ghost signal from Station Nine to the core vault.",
      targetEpisodeCount: 4,
    });
    expect(arcInput.success).toBe(true);

    const plan = storyArcPlanSchema.safeParse({
      schemaVersion: 1,
      name: "Frequency Nine",
      synopsis: "Mira follows an impossible broadcast.",
      centralConflict: "The Guild wants the relay silenced before inspection.",
      theme: "Memory vs erasure",
      tone: "Noir mystery",
      stakes: "The entire outer ring loses oxygen routing.",
      mainDramaticQuestion: "Who is still broadcasting from Station Nine?",
      beginningState: "Mira intercepts a coded tone.",
      middleState: "The Guild seals the transit gate.",
      endState: "The archive lock is opened.",
      phases: [
        {
          id: "phase_1",
          name: "Signal Discovery",
          sequence: 1,
          description: "Establish the anomaly.",
          objectives: ["Decode the first transmission"],
        },
        {
          id: "phase_2",
          name: "Descent",
          sequence: 2,
          description: "Breach the closed tunnels.",
          objectives: ["Reach Station Nine"],
        },
      ],
      milestones: [
        {
          id: "ms_1",
          title: "Decode Broadcast",
          description: "Identify the voice in the static.",
          sequence: 1,
        },
      ],
      roadmap: [
        {
          id: "ep_item_1",
          sequence: 1,
          title: "The Last Signal",
          premise: "An unscheduled bell rings at midnight.",
          objective: "Hook the mystery and introduce Mira's dilemma.",
          expectedPayoff: "Mira recognizes her brother's cadence.",
          endingType: "reveal",
          estimatedDurationMinutes: 8,
        },
      ],
    });
    expect(plan.success).toBe(true);
  });
});

describe("contracts: episodes, evaluation, memory & workflows", () => {
  it("enforces standalone vs arc_dependent episode rules", () => {
    const standaloneValid = episodeGenerationRequestSchema.safeParse({
      universeId: SAMPLE_UUID_1,
      episodeType: "standalone",
      prompt: "A quiet maintenance shift goes sideways.",
    });
    expect(standaloneValid.success).toBe(true);

    const standaloneInvalidWithArc = episodeGenerationRequestSchema.safeParse({
      universeId: SAMPLE_UUID_1,
      storyArcId: SAMPLE_UUID_2,
      episodeType: "standalone",
      prompt: "Should reject standalone with arc ID.",
    });
    expect(standaloneInvalidWithArc.success).toBe(false);

    const arcDependentMissingArc = episodeGenerationRequestSchema.safeParse({
      universeId: SAMPLE_UUID_1,
      episodeType: "arc_dependent",
      prompt: "Missing arc ID.",
    });
    expect(arcDependentMissingArc.success).toBe(false);
  });

  it("validates structured scenes and discriminated beats", () => {
    const validEpisode = structuredEpisodeSchema.safeParse({
      schemaVersion: 1,
      episodeTitle: "The Last Signal",
      synopsis: "Mira intercepts a forbidden broadcast.",
      format: "audio_drama",
      scenes: [
        {
          id: "scene_001",
          sequence: 1,
          heading: "INT. DISPATCH BOOTH — NIGHT",
          locationId: "loc_001",
          time: "night",
          mood: "suspenseful",
          visualDescription: "Condensation streaks across brass dials.",
          charactersPresent: ["char_001"],
          beats: [
            {
              id: "beat_001",
              type: "sound",
              category: "ambience",
              soundCue: "Steady rain on steel",
            },
            { id: "beat_002", type: "action", description: "Mira leans toward the speaker." },
            {
              id: "beat_003",
              type: "dialogue",
              speakerCharacterId: "char_001",
              delivery: "low, measured",
              text: "Station Nine has been offline for six years.",
            },
          ],
          soundDesign: ["Rain", "Relay hum"],
          transition: "hard_cut",
        },
      ],
    });
    expect(validEpisode.success).toBe(true);

    const invalidBeat = structuredEpisodeSchema.safeParse({
      schemaVersion: 1,
      episodeTitle: "Bad",
      synopsis: "Bad beat",
      format: "prose",
      scenes: [
        {
          id: "scene_001",
          sequence: 1,
          heading: "INT. ROOM",
          time: "day",
          mood: "calm",
          visualDescription: "Empty room",
          beats: [{ id: "b1", type: "dialogue", text: "Missing speaker ID" }],
        },
      ],
    });
    expect(invalidBeat.success).toBe(false);
  });

  it("validates quality evaluation, continuity report, proposals, and jobs", () => {
    const evalResult = qualityEvaluationSchema.safeParse({
      schemaVersion: 1,
      overallScore: 8.5,
      dimensionScores: {
        hookStrength: 9,
        narrativeCoherence: 8,
        emotionalImpact: 8,
        dialogueQuality: 9,
        characterConsistency: 9,
        pacing: 8,
        visualizability: 8,
        audioSuitability: 9,
        payoff: 8,
        continuity: 9,
        originality: 8,
        roadmapFulfillment: 9,
      },
      findings: [
        {
          id: "f1",
          dimension: "pacing",
          severity: "suggestion",
          message: "Consider slightly shorter exposition in opening beat.",
          recommendedRevision: "Trim two sentences before the cue.",
          evidence: [{ sceneId: "scene_001", beatId: "beat_002" }],
        },
      ],
      passed: true,
      passReason: "All thresholds met without continuity blockers.",
      wordCountAssessment: {
        targetWordCount: 1015,
        minimumWords: 914,
        maximumWords: 1117,
        actualWords: 1020,
        withinTolerance: true,
      },
    });
    expect(evalResult.success).toBe(true);

    const continuity = continuityReportSchema.safeParse({
      schemaVersion: 1,
      passed: false,
      blockerCount: 1,
      warningCount: 0,
      suggestionCount: 0,
      findings: [
        {
          id: "c1",
          checkType: "deterministic",
          category: "speaker_reference",
          severity: "blocker",
          message: "Unknown character ID referenced in dialogue.",
          evidence: [{ sceneId: "scene_001", beatId: "beat_003" }],
        },
      ],
    });
    expect(continuity.success).toBe(true);

    const proposal = proposedMemoryChangeSchema.safeParse({
      id: "prop_001",
      changeType: "CHARACTER_KNOWLEDGE_CHANGE",
      scope: "ARC",
      targetEntityType: "character",
      targetEntityId: SAMPLE_UUID_2,
      proposal: { knowledgeState: "knows", factSummary: "Signal came from Sector 9" },
      evidence: [{ sceneId: "scene_001", beatId: "beat_003" }],
      rationale: "Mira directly heard the station identifier on the tape.",
      confidence: 0.94,
    });
    expect(proposal.success).toBe(true);

    const job = generationJobPayloadSchema.safeParse({
      runId: SAMPLE_UUID_1,
      userId: SAMPLE_UUID_2,
      workflowType: "episode",
      idempotencyKey: "idem-1",
    });
    expect(job.success).toBe(true);

    const review = reviewActionRequestSchema.safeParse({
      draftVersion: 2,
      decision: "approve",
      approvedProposalIds: [SAMPLE_UUID_3],
      rejectedProposalIds: [],
    });
    expect(review.success).toBe(true);
  });

  it("validates Creation Studio brief, concept, patch, session request, and SSE progress schemas", () => {
    const brief = creativeBriefSchema.parse({
      premise: "Lighthouse keepers hear forbidden transmissions.",
      userConstraints: ["No gore"],
      delegatedDimensions: ["tone"],
    });
    expect(brief.requestedFormat).toBeNull();
    expect(brief.requestedDurationMinutes).toBeNull();
    expect(brief.targetEpisodeCount).toBeNull();
    expect(brief.targetAudience).toBeNull();
    expect(brief.contentBoundaries.ageRating).toBeNull();

    const concept = storyConceptArtifactSchema.safeParse({
      title: "Tideglass Archipelago",
      logline: "Signal keepers trace a phantom harbor chime.",
      premise: "Lighthouse towers channel acoustic memory.",
      genre: "Speculative Mystery",
      tone: "Atmospheric suspense",
      targetAudience: null,
      settingHook: "Seven volcanic islands in thick sea fog.",
      protagonistHook: "Chief Keeper Mara Vance.",
      centralConflict: "Tower Four wakes after decades of silence.",
      episode1Hook: "A distress bell tolls from empty water.",
    });
    expect(concept.success).toBe(true);
    if (concept.success) {
      expect(concept.data.targetFormat).toBeNull();
      expect(concept.data.targetDurationMinutes).toBeNull();
      expect(concept.data.targetEpisodeCount).toBeNull();
      expect(concept.data.contentBoundaries.ageRating).toBeNull();
    }

    const chars = characterCollectionArtifactSchema.safeParse({
      characters: [
        {
          id: "char_mara",
          name: "Mara Vance",
          role: "Protagonist",
          profile: { personalityTraits: ["Observant"] },
          voiceProfile: { voiceDescription: "Measured alto with crisp diction" },
        },
      ],
    });
    expect(chars.success).toBe(true);

    const patch = artifactPatchSchema.safeParse({
      targetArtifactType: "story_concept",
      baseRevision: 1,
      operation: "replace_field",
      path: "tone",
      value: "Dark maritime thriller",
      reason: "User asked for darker tone",
      affectedFields: ["tone"],
    });
    expect(patch.success).toBe(true);

    const sessionReq = createCreationSessionRequestSchema.safeParse({
      initialIdea: "A noir detective in a submerged tram city.",
    });
    expect(sessionReq.success).toBe(true);

    const badPatchReq = patchCreationArtifactRequestSchema.safeParse({
      expectedRevision: 1,
    });
    expect(badPatchReq.success).toBe(false);

    const progress = creationProgressEventSchema.safeParse({
      sessionId: SAMPLE_UUID_1,
      stage: "universe_building",
      status: "active",
      activeArtifactId: SAMPLE_UUID_2,
      activeArtifactType: "story_concept",
      activeArtifactRevision: 1,
      activeGenerationRunId: SAMPLE_UUID_3,
      workflowType: "universe",
      runStatus: "running",
      currentNode: "worldRules",
      progressPercent: 28,
      message: "Building rules...",
      updatedAt: new Date().toISOString(),
    });
    expect(progress.success).toBe(true);

    expect(creationStageSchema.parse("universe_creation_confirmation")).toBe(
      "universe_creation_confirmation",
    );
    expect(creationArtifactTypeSchema.parse("universe_creation_brief")).toBe(
      "universe_creation_brief",
    );
    for (const intent of [
      "give_feedback",
      "revise_concept",
      "explore_alternatives",
      "request_explanation",
      "authorize_universe_creation",
    ]) {
      expect(userIntentSchema.safeParse(intent).success).toBe(true);
    }

    const decision = creativeDecisionSchema.safeParse({
      id: SAMPLE_UUID_1,
      decisionKey: "protagonist",
      topic: "protagonist",
      value: "Audio forensic archivist",
      status: "user_established",
      origin: "user",
      relatedSections: ["protagonistHook", "episode1Hook"],
      revision: 1,
      decidedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(decision.success).toBe(true);

    const readiness = conceptReadinessEvaluationSchema.safeParse({
      isReady: true,
      readinessScore: 86,
      blockingIssues: [],
      warnings: [],
      strengths: ["Strong audio-first hook"],
      recommendedNextAction: "prepare_universe_brief",
    });
    expect(readiness.success).toBe(true);

    const assessment = creativeStateAssessmentSchema.safeParse({
      userGoal: "Shift protagonist to audio archivist",
      feedbackTargetTopic: "protagonist",
      dependentSections: ["protagonistHook", "episode1Hook"],
      clarificationRequired: false,
      stageAdvancementAllowed: false,
      missingInformation: [],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "revise_concept",
      reasoning: "Need to align Episode 1 hook with archivist perspective.",
    });
    expect(assessment.success).toBe(true);

    const briefArtifact = universeCreationBriefArtifactSchema.safeParse({
      sourceConceptArtifactId: SAMPLE_UUID_1,
      sourceConceptRevision: 2,
      workingUniverseTitle: "Echo Vault",
      universeType: "Audio Drama Mystery",
      genre: "Speculative Mystery",
      tone: "Claustrophobic noir",
      settingDirection: "Deep archival cisterns",
      narrativeFoundation: "Forensic archivist unearths spliced confessions.",
      creativeDirection: "Audio Drama · Adult",
      willEstablish: ["World rules", "Key locations", "Main cast"],
      nextStepsSummary: "Confirm to begin universe building.",
    });
    expect(briefArtifact.success).toBe(true);
    if (briefArtifact.success) {
      expect(briefArtifact.data.confirmationPrompt).toBe(
        "Are you ready for me to build this universe?",
      );
    }

    expect(
      authorizeUniverseCreationRequestSchema.safeParse({
        expectedConceptRevision: 2,
        expectedBriefRevision: 1,
        confirmBuild: false,
      }).success,
    ).toBe(false);
    expect(
      authorizeUniverseCreationRequestSchema.safeParse({
        expectedConceptRevision: 2,
        expectedBriefRevision: 1,
        confirmBuild: true,
      }).success,
    ).toBe(true);

    expect(sessionCreativeStateSchema.safeParse({}).success).toBe(true);
  });
});
