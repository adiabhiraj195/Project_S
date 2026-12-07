import {
  universeCreationBriefArtifactSchema,
  type CreativeBrief,
  type CreativeDecision,
  type StoryConceptArtifact,
  type UniverseCreationBriefArtifact,
} from "@story-engine/contracts";
import { ConflictError, ForbiddenError, ValidationError } from "@story-engine/shared";
import type {
  CreationArtifactEntity,
  CreationDecisionEntity,
  CreationSessionEntity,
  UniverseCreationAuthorizationEntity,
} from "../repositories.js";

function clipText(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  if (maxLen <= 3) return trimmed.slice(0, maxLen);
  return `${trimmed.slice(0, maxLen - 3).trimEnd()}...`;
}

function summarizeLeadClause(value: string, fallback: string, maxLen = 220): string {
  const firstClause = value
    .split(/[\n.;—–]+/)
    .map((part) => part.trim())
    .find((part) => part.length >= 3);
  return clipText(firstClause || fallback, maxLen);
}

function splitSentencesOrPhrases(text: string | undefined, maxItems = 4): string[] {
  if (!text) return [];
  return text
    .split(/[\n.;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
    .slice(0, maxItems);
}

function dedupeList(items: string[], max = 8, maxItemLen = 900): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = clipText(item, maxItemLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
    if (out.length >= max) break;
  }
  return out;
}

function formatReadableOutputFormat(format: StoryConceptArtifact["targetFormat"]): string {
  switch (format) {
    case "novel_prose":
      return "Novel-Style Prose";
    case "short_story":
      return "Short Story";
    case "screenplay":
      return "Screenplay";
    case "audio_drama":
      return "Audio Drama";
    case "audiobook_narration":
      return "Audiobook Narration";
    case "stage_play":
      return "Stage Play";
    case "interactive_fiction":
      return "Interactive Fiction";
    case "prose":
      return "Serialized Prose";
    case "narration_script":
      return "Narration Script";
    case null:
      return "Format-Neutral / Undecided";
  }
}

export function generateUniverseCreationBrief(params: {
  conceptArtifactId: string;
  conceptRevision: number;
  concept: StoryConceptArtifact;
  brief: CreativeBrief;
  decisions?: Array<CreationDecisionEntity | CreativeDecision>;
}): UniverseCreationBriefArtifact {
  const { conceptArtifactId, conceptRevision, concept, brief, decisions = [] } = params;

  const approvedOrEstablished = decisions.filter(
    (d) =>
      d.status === "user_approved" ||
      d.status === "user_established" ||
      d.status === "ai_proposed",
  );
  const rejected = decisions.filter((d) => d.status === "user_rejected");

  const worldCharacteristics = dedupeList(
    [
      ...splitSentencesOrPhrases(concept.settingHook, 3),
      ...splitSentencesOrPhrases(brief.settingSummary, 2),
      ...concept.themes.map((t) => `Thematic focus: ${t}`),
      ...approvedOrEstablished
        .filter((d) => /setting|world|atmosphere|tone|genre/i.test(d.topic))
        .map((d) => `${d.topic}: ${d.value}`),
    ],
    8,
    950,
  );

  const assumptionsFromDecisions = approvedOrEstablished
    .filter((d) => /rule|supernatural|magic|tech|mystery|constraint|boundary/i.test(d.topic))
    .map((d) => `${d.topic}: ${d.value}`);

  const importantWorldRulesOrAssumptions = dedupeList(
    [
      ...assumptionsFromDecisions,
      ...brief.userConstraints.filter((c) => c.trim().length <= 500).slice(0, 4),
      ...(concept.contentBoundaries.ageRating || concept.contentBoundaries.exclusions.length > 0
        ? [
            `Content boundaries: ${concept.contentBoundaries.ageRating ?? "Rating undecided"}${
              concept.contentBoundaries.exclusions.length > 0
                ? ` (exclusions: ${concept.contentBoundaries.exclusions.join(", ")})`
                : ""
            }`,
          ]
        : []),
      ...(rejected.length > 0
        ? [`Avoided directions per user feedback: ${rejected.map((r) => r.value).join("; ")}`]
        : []),
    ],
    8,
    950,
  );

  const plannedCharacters: UniverseCreationBriefArtifact["plannedCharacters"] = [
    {
      nameOrRole: summarizeLeadClause(concept.protagonistHook, "Central Protagonist", 260),
      role: "Central Protagonist",
      notes: clipText(concept.protagonistHook, 1950),
    },
  ];
  if (brief.antagonistConcept.trim()) {
    plannedCharacters.push({
      nameOrRole: summarizeLeadClause(brief.antagonistConcept, "Primary Opposition", 260),
      role: "Primary Opposition",
      notes: clipText(brief.antagonistConcept, 1950),
    });
  }
  for (const d of approvedOrEstablished) {
    if (/protagonist|antagonist|cast|character/i.test(d.topic)) {
      const candidateNotes = clipText(d.value, 1950);
      if (
        !plannedCharacters.some(
          (c) =>
            (c.notes ?? "").toLowerCase().includes(candidateNotes.toLowerCase()) ||
            c.nameOrRole.toLowerCase().includes(candidateNotes.toLowerCase()),
        ) &&
        plannedCharacters.length < 5
      ) {
        plannedCharacters.push({
          nameOrRole: summarizeLeadClause(d.value, d.topic, 260),
          role: clipText(d.topic.replace(/_/g, " "), 260),
          notes: clipText(
            d.rationale ? `${d.value} — ${d.rationale}` : d.value,
            1950,
          ),
        });
      }
    }
  }

  const relationshipsAndConflicts = dedupeList(
    [
      concept.centralConflict,
      ...(concept.centralMystery ? [`Central mystery: ${concept.centralMystery}`] : []),
      ...(brief.centralMystery && brief.centralMystery !== concept.centralMystery
        ? [`Mystery thread: ${brief.centralMystery}`]
        : []),
      ...(concept.stakes ? [`Stakes: ${concept.stakes}`] : []),
      ...(brief.stakes && brief.stakes !== concept.stakes ? [`Stakes: ${brief.stakes}`] : []),
    ],
    8,
    1450,
  );

  const narrativeFoundationParts = [
    concept.premise,
    `Opening hook: ${concept.episode1Hook}`,
    ...(concept.narrativePotential ? [`Series trajectory: ${concept.narrativePotential}`] : []),
  ];

  const creativeDirectionParts = [
    `Format: ${formatReadableOutputFormat(concept.targetFormat)}${
      concept.targetDurationMinutes ? ` (~${concept.targetDurationMinutes} min/installment)` : ""
    }${concept.targetEpisodeCount ? ` · Target installments: ${concept.targetEpisodeCount}` : ""}`,
    ...(concept.targetAudience ? [`Target audience: ${concept.targetAudience}`] : []),
    `Genre & Tone: ${concept.genre} — ${concept.tone}`,
    ...(concept.themes.length > 0 ? [`Themes: ${concept.themes.join(", ")}`] : []),
  ];

  return universeCreationBriefArtifactSchema.parse({
    sourceConceptArtifactId: conceptArtifactId,
    sourceConceptRevision: conceptRevision,
    workingUniverseTitle: clipText(concept.title, 160),
    universeType: clipText(
      concept.targetFormat
        ? `${formatReadableOutputFormat(concept.targetFormat)} ${concept.genre} Universe`
        : `${concept.genre} Narrative Universe`,
      240,
    ),
    genre: clipText(concept.genre, 100),
    tone: clipText(concept.tone, 300),
    settingDirection:
      brief.settingSummary && !concept.settingHook.includes(brief.settingSummary)
        ? clipText(`${concept.settingHook} (${brief.settingSummary})`, 2450)
        : clipText(concept.settingHook, 2450),
    worldCharacteristics:
      worldCharacteristics.length > 0
        ? worldCharacteristics
        : [clipText(concept.settingHook, 950)],
    importantWorldRulesOrAssumptions:
      importantWorldRulesOrAssumptions.length > 0
        ? importantWorldRulesOrAssumptions
        : ["Internal world rules will adhere to the approved premise and tone."],
    plannedCharacters,
    relationshipsAndConflicts:
      relationshipsAndConflicts.length > 0
        ? relationshipsAndConflicts
        : [clipText(concept.centralConflict, 1450)],
    narrativeFoundation: clipText(narrativeFoundationParts.join("\n\n"), 4900),
    creativeDirection: clipText(creativeDirectionParts.join(" · "), 2900),
    willEstablish: [
      "The universe's foundational world rules, constraints, and lore assumptions.",
      "Core locations and rich sensory atmosphere grounded in your setting direction.",
      "Main characters, expressive dialogue traits, motivations, and secrets.",
      "Starting character relationships, alliances, and central conflicts.",
    ],
    nextStepsSummary:
      "After the universe is generated, you'll review the World Foundation, Cast & Relationships, and Universe Summary before we create the first Story Arc and develop its opening episode.",
    confirmationPrompt: "Are you ready for me to build this universe?",
  });
}

export function isNonAuthorizingAffirmationOrDelegationText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (
    /\b(surprise me|you decide|dealer's choice|up to you|your call|just pick|let's explore|explore this|what if)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  if (
    /^(looks good|looks great|looks interesting|interesting|i like the direction|i like this direction|sounds good|sounds interesting|cool|nice)[.! ]*$/.test(
      lower,
    )
  ) {
    return true;
  }
  return false;
}

export function isExplicitUniverseAuthorizationText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("?")) return false;
  if (isNonAuthorizingAffirmationOrDelegationText(lower)) return false;
  if (
    /\b(don't|do not|not ready|hold on|wait|stop|change|revise|modify|instead|except|what if|explore)\b/.test(
      lower,
    )
  ) {
    return false;
  }

  return (
    /\b(build\s+(this|the)\s+universe|create\s+(this|the)\s+universe|generate\s+(this|the)\s+universe|start\s+(building|creating|generating)\s+(this|the)\s+universe|authorize\s+universe|confirm\s+universe)\b/.test(
      lower,
    ) ||
    /\b(yes|yeah|yep|sure|okay|ok|please|go ahead)\b.*\b(build|create|generate)\s+(it|this|the\s+universe)\b/.test(
      lower,
    ) ||
    /^(go ahead and (build|create|generate) (it|this|the universe)|yes,?\s*(build|create) (it|this)|build it)\b[!.]?$/.test(
      lower,
    )
  );
}

export interface ValidateUniverseCreationAuthorizationInput {
  session: CreationSessionEntity;
  userId: string;
  conceptArtifact: CreationArtifactEntity | null;
  briefArtifact: CreationArtifactEntity | null;
  expectedConceptRevision: number;
  expectedBriefRevision: number;
  explicitAuthorization: boolean;
  authorizationMethod: "button" | "natural_language";
  authorizationText?: string;
  existingAuthorization?: UniverseCreationAuthorizationEntity | null;
}

export type ValidateUniverseCreationAuthorizationResult =
  | {
      kind: "authorized";
      conceptArtifact: CreationArtifactEntity;
      briefArtifact: CreationArtifactEntity;
      brief: UniverseCreationBriefArtifact;
    }
  | {
      kind: "idempotent_replay";
      existingAuthorization: UniverseCreationAuthorizationEntity;
    };

export function validateUniverseCreationAuthorization(
  params: ValidateUniverseCreationAuthorizationInput,
): ValidateUniverseCreationAuthorizationResult {
  const {
    session,
    userId,
    conceptArtifact,
    briefArtifact,
    expectedConceptRevision,
    expectedBriefRevision,
    explicitAuthorization,
    authorizationMethod,
    authorizationText,
    existingAuthorization,
  } = params;

  // 1. Authenticated user owns the session
  if (session.userId !== userId) {
    throw new ForbiddenError(
      "You do not have permission to authorize universe creation for this session.",
    );
  }
  if (session.status === "archived") {
    throw new ConflictError("Cannot authorize universe creation on an archived session.");
  }
  if (session.status === "paused") {
    throw new ConflictError("Resume this paused session before authorizing universe creation.");
  }

  // 7. Idempotent check for equivalent universe-generation operation already triggered
  if (
    existingAuthorization &&
    existingAuthorization.conceptRevision === expectedConceptRevision &&
    existingAuthorization.briefRevision === expectedBriefRevision
  ) {
    return {
      kind: "idempotent_replay",
      existingAuthorization,
    };
  }

  // 2. Current stage must be universe_creation_confirmation
  if (session.stage !== "universe_creation_confirmation") {
    throw new ConflictError(
      `Universe creation requires stage 'universe_creation_confirmation', but session is at '${session.stage}'.`,
    );
  }

  // 3. Active concept must exist, not be superseded, be approved, and match revision
  if (!conceptArtifact || conceptArtifact.sessionId !== session.id) {
    throw new ConflictError("Approved Story Concept artifact is required before building a universe.");
  }
  if (conceptArtifact.artifactType !== "story_concept") {
    throw new ValidationError("Expected a story_concept artifact for universe authorization.");
  }
  if (conceptArtifact.status === "superseded") {
    throw new ConflictError("Story Concept revision has been superseded.", "STALE_VERSION");
  }
  if (conceptArtifact.status !== "approved") {
    throw new ConflictError(
      `Story Concept must be approved before authorizing universe creation (current status: '${conceptArtifact.status}').`,
    );
  }
  if (conceptArtifact.revision !== expectedConceptRevision) {
    throw new ConflictError(
      `Concept revision is stale (expected ${expectedConceptRevision}, actual ${conceptArtifact.revision}).`,
      "STALE_VERSION",
    );
  }

  // 4. Universe Creation Brief must exist and be valid
  if (!briefArtifact || briefArtifact.sessionId !== session.id) {
    throw new ConflictError("Universe Creation Brief must be prepared before authorizing universe creation.");
  }
  if (briefArtifact.artifactType !== "universe_creation_brief") {
    throw new ValidationError("Expected a universe_creation_brief artifact for universe authorization.");
  }
  if (briefArtifact.status === "superseded") {
    throw new ConflictError("Universe Creation Brief revision has been superseded.", "STALE_VERSION");
  }
  const parsedBrief = universeCreationBriefArtifactSchema.safeParse(briefArtifact.content);
  if (!parsedBrief.success) {
    throw new ValidationError("Universe Creation Brief artifact content is invalid.", {
      issues: parsedBrief.error.issues,
    });
  }

  // 5. Authorization must refer to current concept & brief revisions
  if (briefArtifact.revision !== expectedBriefRevision) {
    throw new ConflictError(
      `Universe Creation Brief revision is stale (expected ${expectedBriefRevision}, actual ${briefArtifact.revision}).`,
      "STALE_VERSION",
    );
  }
  if (parsedBrief.data.sourceConceptRevision !== conceptArtifact.revision) {
    throw new ConflictError(
      `Universe Creation Brief references concept revision ${parsedBrief.data.sourceConceptRevision}, which does not match current approved concept revision ${conceptArtifact.revision}.`,
      "STALE_VERSION",
    );
  }

  // 6. Explicit user authorization must exist
  if (!explicitAuthorization) {
    throw new ConflictError("Explicit user authorization is required to start universe creation.");
  }
  if (
    authorizationMethod === "natural_language" &&
    !isExplicitUniverseAuthorizationText(authorizationText ?? "")
  ) {
    throw new ConflictError(
      "Natural-language message was not an explicit authorization to build the universe.",
    );
  }

  // 7. Prevent duplicate/conflicting universe-generation trigger on the session
  if (existingAuthorization || session.universeId || session.activeGenerationRunId) {
    throw new ConflictError("A universe creation operation has already been triggered for this session.");
  }

  return {
    kind: "authorized",
    conceptArtifact,
    briefArtifact,
    brief: parsedBrief.data,
  };
}
