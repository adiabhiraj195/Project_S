import { hashPassword } from "@story-engine/shared";
import { createPrismaClient, Prisma } from "../src/client.js";

const SEED_IDS = {
  userId: "10000000-0000-4000-8000-000000000001",
  universeId: "20000000-0000-4000-8000-000000000001",
  universeVersionId: "20000000-0000-4000-8000-000000000011",
  rule1Id: "21000000-0000-4000-8000-000000000001",
  rule2Id: "21000000-0000-4000-8000-000000000002",
  loc1Id: "22000000-0000-4000-8000-000000000001",
  loc2Id: "22000000-0000-4000-8000-000000000002",
  charMiraId: "23000000-0000-4000-8000-000000000001",
  charTomasId: "23000000-0000-4000-8000-000000000002",
  charKellId: "23000000-0000-4000-8000-000000000003",
  relMiraTomasId: "24000000-0000-4000-8000-000000000001",
  relMiraKellId: "24000000-0000-4000-8000-000000000002",
  arcId: "30000000-0000-4000-8000-000000000001",
  arcVersionId: "30000000-0000-4000-8000-000000000011",
  phase1Id: "31000000-0000-4000-8000-000000000001",
  phase2Id: "31000000-0000-4000-8000-000000000002",
  roadmap1Id: "32000000-0000-4000-8000-000000000001",
  roadmap2Id: "32000000-0000-4000-8000-000000000002",
  roadmap3Id: "32000000-0000-4000-8000-000000000003",
  thread1Id: "33000000-0000-4000-8000-000000000001",
  episode1Id: "40000000-0000-4000-8000-000000000001",
  episode1VersionId: "40000000-0000-4000-8000-000000000011",
  canonicalEvent1Id: "50000000-0000-4000-8000-000000000001",
  knowledge1Id: "51000000-0000-4000-8000-000000000001",
  memory1Id: "52000000-0000-4000-8000-000000000001",
};

export async function runSeed(databaseUrl?: string): Promise<void> {
  const prisma = createPrismaClient(databaseUrl);

  try {
    const passwordHash = await hashPassword("DemoPassword123!");

    await prisma.user.upsert({
      where: { id: SEED_IDS.userId },
      update: {
        displayName: "Sample Creator",
      },
      create: {
        id: SEED_IDS.userId,
        email: "demo@storyengine.local",
        passwordHash,
        displayName: "Sample Creator",
      },
    });

    const universeSnapshot = {
      schemaVersion: 1,
      name: "The Echo Line (Sample)",
      description:
        "Sample universe: A subterranean railway network beneath a drowned coastline where acoustic crystals replay echoes of the past.",
      premise:
        "When decommissioned transit tunnels start broadcasting voices from missing dispatchers, night-shift operators must uncover who reopened the sealed rings.",
      genre: "Speculative Mystery",
      subgenres: ["Audio Noir", "Gaslamp Sci-Fi"],
      tone: "Atmospheric, intimate, and suspenseful",
      emotionalPalette: ["melancholy", "curiosity", "quiet dread"],
      targetAudience: "Adult / YA+",
      contentBoundaries: {
        ageRating: "TV-14",
        exclusions: ["Graphic gore", "Gratuitous cruelty"],
      },
    };

    await prisma.universe.upsert({
      where: { id: SEED_IDS.universeId },
      update: {},
      create: {
        id: SEED_IDS.universeId,
        ownerId: SEED_IDS.userId,
        name: universeSnapshot.name,
        slug: "the-echo-line-sample",
        description: universeSnapshot.description,
        premise: universeSnapshot.premise,
        genre: universeSnapshot.genre,
        subgenres: universeSnapshot.subgenres,
        tone: universeSnapshot.tone,
        targetAudience: universeSnapshot.targetAudience,
        contentBoundaries: universeSnapshot.contentBoundaries,
        worldOverview:
          "Seven concentric subterranean rail rings carved into sea-cliff basalt protect coastal settlements from perpetual storm surges.",
        geographySummary:
          "Upper Concourse, Middle Switchyard, and the flooded Outer Rings connected by brass pneumatic relays.",
        historyAndTimeline: {
          summary: "Constructed a century ago; Outer Rings sealed after the Winter Collapse.",
          eras: [
            {
              id: "era_sample_1",
              eraName: "The Brass Charter",
              timeframe: "Years 1-45",
              summary: "The Signal Guild unified the seven transit rings.",
              keyEvents: ["Discovery of resonant quartz veins"],
            },
          ],
        },
        societyAndCulture:
          "Shift workers measure time by train bells and guard personal voice recordings like heirlooms.",
        factions: [
          {
            id: "fac_sample_1",
            name: "Signal Guild",
            description: "Technicians controlling timetable switches and relay locks.",
            goals: ["Prevent unauthorized ring openings"],
          },
        ],
        powerOrTechSystems: {
          name: "Resonant Quartz",
          overview: "Pressurized quartz cylinders store and re-emit human speech and signal tones.",
          limitations: ["Continuous playback past ten minutes fractures the crystal matrix."],
          costs: ["Operators suffer auditory memory bleed after prolonged exposure."],
        },
        centralConflicts: [
          "The Signal Guild suppresses records of the Winter Collapse while missing workers echo over closed lines.",
        ],
        centralMysteries: ["Why did Station Nine broadcast an unscheduled arrival chime?"],
        status: "approved",
        currentVersion: 1,
        isSample: true,
      },
    });

    await prisma.universeVersion.upsert({
      where: { id: SEED_IDS.universeVersionId },
      update: {},
      create: {
        id: SEED_IDS.universeVersionId,
        universeId: SEED_IDS.universeId,
        version: 1,
        snapshot: universeSnapshot,
        createdBy: SEED_IDS.userId,
        changeSummary: "Initial sample baseline canon",
      },
    });

    await prisma.worldRule.upsert({
      where: { id: SEED_IDS.rule1Id },
      update: {},
      create: {
        id: SEED_IDS.rule1Id,
        universeId: SEED_IDS.universeId,
        title: "Ten-Minute Quartz Fracture Limit",
        description:
          "No resonant quartz cylinder can sustain active playback beyond ten continuous minutes without shattering.",
        category: "Technology",
        constraintType: "limited",
        severity: "hard",
        examples: ["Relay Four cracked during emergency evacuation broadcasts."],
        isCanonical: true,
        version: 1,
      },
    });

    await prisma.worldRule.upsert({
      where: { id: SEED_IDS.rule2Id },
      update: {},
      create: {
        id: SEED_IDS.rule2Id,
        universeId: SEED_IDS.universeId,
        title: "Sealed Outer Ring Airlocks",
        description:
          "Bulkhead gates below Ring Five require dual mechanical keys held separately by the Guild Warden and Chief Dispatcher.",
        category: "Infrastructure",
        constraintType: "impossible",
        severity: "hard",
        examples: ["Solo override triggers an immediate pressure lockdown."],
        isCanonical: true,
        version: 1,
      },
    });

    await prisma.location.upsert({
      where: { id: SEED_IDS.loc1Id },
      update: {},
      create: {
        id: SEED_IDS.loc1Id,
        universeId: SEED_IDS.universeId,
        name: "Booth Seven — Middle Switchyard",
        description: "Glass-fronted brass control booth overlooking flooded freight tracks.",
        region: "Middle Ring",
        attributes: {
          atmosphere: "Humid ozone and wet iron",
          notableFeatures: ["Copper patchboard", "Quartz cylinder rack"],
          audioAmbienceHints: ["Steady tunnel rain", "Relay ticks", "Distant track groan"],
        },
        status: "active",
        version: 1,
      },
    });

    await prisma.location.upsert({
      where: { id: SEED_IDS.loc2Id },
      update: {},
      create: {
        id: SEED_IDS.loc2Id,
        universeId: SEED_IDS.universeId,
        name: "Station Nine (Sealed)",
        description: "Decommissioned deep-ring platform abandoned during the Winter Collapse.",
        region: "Outer Ring",
        attributes: {
          atmosphere: "Cold stagnant air with faint amber lantern glow",
          notableFeatures: ["Stopped station clock", "Collapsed freight tunnel"],
          audioAmbienceHints: ["Dripping cavern echoes", "Metallic rail hum"],
        },
        status: "hidden",
        version: 1,
      },
    });

    await prisma.character.upsert({
      where: { id: SEED_IDS.charMiraId },
      update: {},
      create: {
        id: SEED_IDS.charMiraId,
        universeId: SEED_IDS.universeId,
        name: "Mira Hale",
        aliases: ["Night Dispatch 7"],
        role: "Night-shift Switchboard Dispatcher",
        profile: {
          ageOrRange: "Early 30s",
          occupation: "Dispatcher",
          personalityTraits: ["Methodical", "Stubborn", "Quietly empathetic"],
          motivations: ["Learn what happened to her brother Tomas during the Winter Collapse"],
          weaknessesAndLimitations: ["Mild auditory bleed after long shift monitoring"],
          skillsAndAbilities: ["Reads Morse relay patterns by ear"],
        },
        voiceProfile: {
          voiceDescription: "Measured contralto, calm under tension, crisp consonant pacing.",
          pitch: "medium-low",
          pacing: "deliberate",
        },
        currentState: {
          locationId: SEED_IDS.loc1Id,
          physicalCondition: "fatigued",
          emotionalState: "alert",
          possessions: ["Brass switch key", "Cracked quartz log cylinder"],
        },
        status: "active",
        version: 1,
      },
    });

    await prisma.character.upsert({
      where: { id: SEED_IDS.charTomasId },
      update: {},
      create: {
        id: SEED_IDS.charTomasId,
        universeId: SEED_IDS.universeId,
        name: "Tomas Hale",
        aliases: ["Line-Walker Nine"],
        role: "Missing Acoustic Engineer",
        profile: {
          ageOrRange: "Late 20s",
          occupation: "Line Engineer",
          personalityTraits: ["Idealistic", "Improvisational"],
          motivations: ["Preserve the voices trapped in deep-ring relays"],
          secrets: ["Hid an unlogged quartz master cylinder beneath Station Nine"],
        },
        voiceProfile: {
          voiceDescription:
            "Warm tenor, slightly hurried cadence, audible warmth even over static.",
          pitch: "medium",
          pacing: "brisk",
        },
        currentState: {
          locationId: SEED_IDS.loc2Id,
          physicalCondition: "unknown",
          emotionalState: "unknown",
        },
        status: "missing",
        version: 1,
      },
    });

    await prisma.character.upsert({
      where: { id: SEED_IDS.charKellId },
      update: {},
      create: {
        id: SEED_IDS.charKellId,
        universeId: SEED_IDS.universeId,
        name: "Warden Kell",
        aliases: ["Chief Steward"],
        role: "Signal Guild Enforcement Lead",
        profile: {
          ageOrRange: "50s",
          occupation: "Guild Warden",
          personalityTraits: ["Pragmatic", "Secretive", "Protective of order"],
          motivations: ["Keep Outer Ring bulkheads sealed at all costs"],
        },
        voiceProfile: {
          voiceDescription: "Gravelly baritone, unhurried authority, dry cadence.",
          pitch: "low",
          pacing: "slow",
        },
        currentState: {
          locationId: SEED_IDS.loc1Id,
          physicalCondition: "healthy",
          emotionalState: "guarded",
        },
        status: "active",
        version: 1,
      },
    });

    await prisma.characterRelationship.upsert({
      where: { id: SEED_IDS.relMiraTomasId },
      update: {},
      create: {
        id: SEED_IDS.relMiraTomasId,
        universeId: SEED_IDS.universeId,
        sourceCharacterId: SEED_IDS.charMiraId,
        targetCharacterId: SEED_IDS.charTomasId,
        scopeType: "UNIVERSE",
        scopeId: null,
        scopeKey: "UNIVERSE",
        relationshipType: "siblings",
        description: "Brother and sister separated six years ago when Station Nine flooded.",
        isSymmetric: true,
        currentState: {
          trustLevel: "devoted",
          status: "separated",
          summary: "Mira refuses to accept Tomas's official death certificate.",
          tensions: ["Unanswered six-year silence"],
        },
        version: 1,
      },
    });

    await prisma.characterRelationship.upsert({
      where: { id: SEED_IDS.relMiraKellId },
      update: {},
      create: {
        id: SEED_IDS.relMiraKellId,
        universeId: SEED_IDS.universeId,
        sourceCharacterId: SEED_IDS.charMiraId,
        targetCharacterId: SEED_IDS.charKellId,
        scopeType: "UNIVERSE",
        scopeId: null,
        scopeKey: "UNIVERSE",
        relationshipType: "subordinate_and_warden",
        description: "Mira reports switchyard logs to Kell while quietly investigating him.",
        isSymmetric: false,
        currentState: {
          trustLevel: "distrustful",
          status: "strained_professional",
          summary: "Kell signed the order sealing Station Nine.",
          tensions: ["Missing maintenance logs from Year 94"],
        },
        version: 1,
      },
    });

    const arcPlan = {
      schemaVersion: 1,
      name: "Frequency Nine (Sample)",
      synopsis:
        "Mira decodes a live acoustic signal originating behind the sealed bulkheads of Station Nine.",
      centralConflict: "Uncovering the truth of Station Nine before the Guild purges the relays.",
      theme: "Memory against institutional erasure",
      tone: "Tense audio noir",
      stakes: "If the deep relays flood, every unarchived voice—and any survivor—is lost.",
      mainDramaticQuestion: "How is Tomas broadcasting from a station sealed six years ago?",
      beginningState: "An impossible chime rings on Booth Seven's dead board.",
      middleState: "Mira finds falsified bulkhead pressure logs.",
      endState: "The Station Nine seal is lifted under storm surge.",
      phases: [
        {
          id: SEED_IDS.phase1Id,
          name: "Echoes on the Board",
          sequence: 1,
          description: "The phantom broadcast triggers an unauthorized investigation.",
          objectives: ["Confirm the transmission source", "Evade Guild sweep"],
        },
        {
          id: SEED_IDS.phase2Id,
          name: "Below the Floodline",
          sequence: 2,
          description: "Descent to Station Nine.",
          objectives: ["Obtain the second bulkhead key", "Enter Station Nine"],
        },
      ],
      milestones: [
        {
          id: "ms_sample_1",
          title: "Verify the Ghost Signal",
          description: "Match the voice cadence on the switchboard tape.",
          sequence: 1,
          requiredConditions: [],
          outcomes: ["Mira commits to descending below Ring Five"],
        },
      ],
      roadmap: [
        {
          id: SEED_IDS.roadmap1Id,
          sequence: 1,
          title: "The Last Signal",
          premise:
            "During a midnight storm, a decommissioned indicator lamp lights on Booth Seven.",
          objective: "Establish Mira's routine, the quartz tech rules, and the impossible signal.",
          expectedPayoff: "Mira hears Tomas's voice calling her childhood shorthand.",
          endingType: "reveal",
          estimatedDurationMinutes: 6,
          status: "published",
        },
        {
          id: SEED_IDS.roadmap2Id,
          sequence: 2,
          title: "The Salt Switchyard",
          premise: "Mira tracks the secondary relay line while Warden Kell orders a line scrub.",
          objective: "Escalate the Guild obstacle and uncover falsified maintenance logs.",
          expectedPayoff: "Mira secures a duplicate bulkhead cipher from the archives.",
          endingType: "transition",
          estimatedDurationMinutes: 7,
          status: "ready",
        },
        {
          id: SEED_IDS.roadmap3Id,
          sequence: 3,
          title: "Beneath Station Nine",
          premise: "Descending into the flooded deep ring before the storm valve opens.",
          objective: "Confront the truth behind the Winter Collapse.",
          expectedPayoff: "The master quartz vault opens.",
          endingType: "closure",
          estimatedDurationMinutes: 8,
          status: "planned",
        },
      ],
    };

    await prisma.storyArc.upsert({
      where: { id: SEED_IDS.arcId },
      update: {},
      create: {
        id: SEED_IDS.arcId,
        universeId: SEED_IDS.universeId,
        name: arcPlan.name,
        synopsis: arcPlan.synopsis,
        plan: arcPlan,
        status: "active",
        currentVersion: 1,
      },
    });

    await prisma.storyArcVersion.upsert({
      where: { id: SEED_IDS.arcVersionId },
      update: {},
      create: {
        id: SEED_IDS.arcVersionId,
        storyArcId: SEED_IDS.arcId,
        version: 1,
        snapshot: arcPlan,
        changeSummary: "Approved sample arc plan",
      },
    });

    await prisma.narrativePhase.upsert({
      where: { id: SEED_IDS.phase1Id },
      update: {},
      create: {
        id: SEED_IDS.phase1Id,
        storyArcId: SEED_IDS.arcId,
        name: "Echoes on the Board",
        sequence: 1,
        description: "The phantom broadcast triggers an unauthorized investigation.",
        objectives: ["Confirm the transmission source", "Evade Guild sweep"],
      },
    });

    await prisma.narrativePhase.upsert({
      where: { id: SEED_IDS.phase2Id },
      update: {},
      create: {
        id: SEED_IDS.phase2Id,
        storyArcId: SEED_IDS.arcId,
        name: "Below the Floodline",
        sequence: 2,
        description: "Descent to Station Nine.",
        objectives: ["Obtain the second bulkhead key", "Enter Station Nine"],
      },
    });

    await prisma.plotThread.upsert({
      where: { id: SEED_IDS.thread1Id },
      update: {},
      create: {
        id: SEED_IDS.thread1Id,
        universeId: SEED_IDS.universeId,
        storyArcId: SEED_IDS.arcId,
        title: "Origin of the Station Nine Transmission",
        description: "An active signal repeats on a line officially severed six years ago.",
        status: "active",
        metadata: { sample: true },
      },
    });

    await prisma.episodeRoadmapItem.upsert({
      where: { id: SEED_IDS.roadmap1Id },
      update: {},
      create: {
        id: SEED_IDS.roadmap1Id,
        storyArcId: SEED_IDS.arcId,
        sequence: 1,
        title: "The Last Signal",
        premise: "During a midnight storm, a decommissioned indicator lamp lights on Booth Seven.",
        objective: "Establish Mira's routine, the quartz tech rules, and the impossible signal.",
        expectedPayoff: "Mira hears Tomas's voice calling her childhood shorthand.",
        dependencies: [],
        focusCharacterIds: [SEED_IDS.charMiraId, SEED_IDS.charKellId],
        plotThreadIds: [SEED_IDS.thread1Id],
        endingType: "reveal",
        estimatedDurationMinutes: 6,
        status: "published",
      },
    });

    await prisma.episodeRoadmapItem.upsert({
      where: { id: SEED_IDS.roadmap2Id },
      update: {},
      create: {
        id: SEED_IDS.roadmap2Id,
        storyArcId: SEED_IDS.arcId,
        sequence: 2,
        title: "The Salt Switchyard",
        premise: "Mira tracks the secondary relay line while Warden Kell orders a line scrub.",
        objective: "Escalate the Guild obstacle and uncover falsified maintenance logs.",
        expectedPayoff: "Mira secures a duplicate bulkhead cipher from the archives.",
        dependencies: [SEED_IDS.roadmap1Id],
        focusCharacterIds: [SEED_IDS.charMiraId, SEED_IDS.charKellId],
        plotThreadIds: [SEED_IDS.thread1Id],
        endingType: "transition",
        estimatedDurationMinutes: 7,
        status: "ready",
      },
    });

    await prisma.episodeRoadmapItem.upsert({
      where: { id: SEED_IDS.roadmap3Id },
      update: {},
      create: {
        id: SEED_IDS.roadmap3Id,
        storyArcId: SEED_IDS.arcId,
        sequence: 3,
        title: "Beneath Station Nine",
        premise: "Descending into the flooded deep ring before the storm valve opens.",
        objective: "Confront the truth behind the Winter Collapse.",
        expectedPayoff: "The master quartz vault opens.",
        dependencies: [SEED_IDS.roadmap2Id],
        focusCharacterIds: [SEED_IDS.charMiraId, SEED_IDS.charTomasId],
        plotThreadIds: [SEED_IDS.thread1Id],
        endingType: "closure",
        estimatedDurationMinutes: 8,
        status: "planned",
      },
    });

    const structuredEpisode = {
      schemaVersion: 1,
      episodeTitle: "The Last Signal (Sample)",
      synopsis:
        "On a storm-wracked night shift, Mira intercepts an impossible quartz relay broadcast from sealed Station Nine.",
      format: "audio_drama",
      scenes: [
        {
          id: "scene_001",
          sequence: 1,
          heading: "INT. BOOTH SEVEN — MIDDLE SWITCHYARD — NIGHT",
          locationId: SEED_IDS.loc1Id,
          environment: "Brass switchboard booth overlooking flooded tracks",
          time: "night",
          mood: "suspenseful",
          lighting: "Warm tungsten lamp over wet glass",
          visualDescription:
            "Rain hammers the upper vents while a single amber lamp flickers above switch nine.",
          charactersPresent: [SEED_IDS.charMiraId, SEED_IDS.charKellId],
          beats: [
            {
              id: "beat_001",
              type: "sound",
              category: "ambience",
              soundCue: "Steady subterranean storm drain roar and rhythmic brass relay ticks.",
              intensity: "moderate",
            },
            {
              id: "beat_002",
              type: "narration",
              text: "At two in the morning, every lamp below Ring Five is supposed to stay dark.",
              delivery: "quiet, intimate",
            },
            {
              id: "beat_003",
              type: "dialogue",
              speakerCharacterId: SEED_IDS.charMiraId,
              delivery: "hushed, startled",
              emotion: "disbelief",
              text: "Switch nine has no power feed. Who patched the line?",
            },
            {
              id: "beat_004",
              type: "sound",
              category: "effect",
              soundCue: "Static hiss clears into a three-beat quartz chime followed by breathing.",
              intensity: "prominent",
            },
            {
              id: "beat_005",
              type: "dialogue",
              speakerCharacterId: SEED_IDS.charTomasId,
              delivery: "tinny, strained through static",
              emotion: "urgent",
              text: "Mira—if the upper gauge still reads red, don't let Kell open the flood valve.",
            },
          ],
          soundDesign: ["Tunnel rain", "Brass switch click", "Resonant quartz static"],
          transition: "fade_out",
        },
      ],
    };

    const renderedText = [
      "SCENE 1 — INT. BOOTH SEVEN — MIDDLE SWITCHYARD — NIGHT",
      "[SFX / AMBIENCE]: Steady subterranean storm drain roar and rhythmic brass relay ticks.",
      "NARRATOR (quiet, intimate): At two in the morning, every lamp below Ring Five is supposed to stay dark.",
      "MIRA HALE (hushed, startled): Switch nine has no power feed. Who patched the line?",
      "[SFX / EFFECT]: Static hiss clears into a three-beat quartz chime followed by breathing.",
      "TOMAS HALE (tinny, strained through static): Mira—if the upper gauge still reads red, don't let Kell open the flood valve.",
    ].join("\n\n");

    const wordCount = renderedText.split(/\s+/).filter(Boolean).length;

    await prisma.episode.upsert({
      where: { id: SEED_IDS.episode1Id },
      update: {},
      create: {
        id: SEED_IDS.episode1Id,
        universeId: SEED_IDS.universeId,
        storyArcId: SEED_IDS.arcId,
        roadmapItemId: SEED_IDS.roadmap1Id,
        type: "arc_dependent",
        title: "The Last Signal (Sample)",
        synopsis: structuredEpisode.synopsis,
        durationMinutes: 6,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        status: "published",
        currentDraftVersion: 1,
      },
    });

    await prisma.episodeVersion.upsert({
      where: { id: SEED_IDS.episode1VersionId },
      update: {},
      create: {
        id: SEED_IDS.episode1VersionId,
        episodeId: SEED_IDS.episode1Id,
        version: 1,
        structuredContent: structuredEpisode,
        renderedContent: renderedText,
        wordCount,
        narrationWordCount: wordCount,
        isPublished: true,
        createdBy: SEED_IDS.userId,
        changeSummary: "Initial sample published episode",
      },
    });

    await prisma.episode.update({
      where: { id: SEED_IDS.episode1Id },
      data: {
        publishedVersionId: SEED_IDS.episode1VersionId,
      },
    });

    await prisma.canonicalEvent.upsert({
      where: { id: SEED_IDS.canonicalEvent1Id },
      update: {},
      create: {
        id: SEED_IDS.canonicalEvent1Id,
        universeId: SEED_IDS.universeId,
        storyArcId: SEED_IDS.arcId,
        episodeId: SEED_IDS.episode1Id,
        episodeVersionId: SEED_IDS.episode1VersionId,
        eventType: "SIGNAL_INTERCEPTED",
        scope: "ARC",
        description: "Mira intercepted Tomas's warning transmission from sealed Station Nine.",
        payload: { sceneId: "scene_001", beatId: "beat_005", sample: true },
        effectiveSequence: 1,
        approvedBy: SEED_IDS.userId,
      },
    });

    await prisma.characterKnowledge.upsert({
      where: { id: SEED_IDS.knowledge1Id },
      update: {},
      create: {
        id: SEED_IDS.knowledge1Id,
        universeId: SEED_IDS.universeId,
        characterId: SEED_IDS.charMiraId,
        canonicalEventId: SEED_IDS.canonicalEvent1Id,
        factSummary: "Tomas's voice transmitted a warning against opening the flood valve.",
        knowledgeState: "knows",
        sourceType: "witnessed",
        evidence: [{ sceneId: "scene_001", beatId: "beat_005" }],
        confidence: 1,
        scopeType: "ARC",
        scopeId: SEED_IDS.arcId,
      },
    });

    await prisma.memoryRecord.upsert({
      where: { id: SEED_IDS.memory1Id },
      update: {},
      create: {
        id: SEED_IDS.memory1Id,
        universeId: SEED_IDS.universeId,
        storyArcId: SEED_IDS.arcId,
        characterId: SEED_IDS.charMiraId,
        episodeId: SEED_IDS.episode1Id,
        memoryLayer: "EPISODE",
        sourceType: "episode_version",
        sourceId: SEED_IDS.episode1VersionId,
        sourceVersion: 1,
        chunkIndex: 0,
        memoryType: "episode_summary",
        content:
          "Sample Episode 1: Mira Hale intercepted an impossible transmission from Tomas Hale on Station Nine warning against opening the flood valve.",
        metadata: { sample: true, episodeTitle: "The Last Signal (Sample)" },
      },
    });

    await prisma.playbackProgress.upsert({
      where: {
        userId_episodeId_episodeVersionId: {
          userId: SEED_IDS.userId,
          episodeId: SEED_IDS.episode1Id,
          episodeVersionId: SEED_IDS.episode1VersionId,
        },
      },
      update: {},
      create: {
        userId: SEED_IDS.userId,
        episodeId: SEED_IDS.episode1Id,
        episodeVersionId: SEED_IDS.episode1VersionId,
        positionSeconds: 0,
        completed: false,
      },
    });

    await prisma.$executeRaw(Prisma.sql`SELECT 1 FROM pg_extension WHERE extname = 'vector'`);
  } finally {
    await prisma.$disconnect();
  }
}

const isEntryPoint = typeof process.argv[1] === "string" && process.argv[1].endsWith("seed.ts");

if (isEntryPoint) {
  void runSeed()
    .then(() => {
      console.log("Seed completed successfully.");
    })
    .catch((err: unknown) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
