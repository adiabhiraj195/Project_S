import {
  Annotation,
  Command,
  END,
  MemorySaver,
  START,
  StateGraph,
  interrupt,
} from "@langchain/langgraph";
import type { Client } from "langsmith";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DeterministicTestChatProvider, traceWorkflowExecution } from "@story-engine/ai";

describe("Workflow LangSmith trace integration", () => {
  it("nests LangGraph nodes and LLM calls under root workflow trace across interrupt and resume", async () => {
    const createdRuns: Array<{
      id: string;
      name: string;
      runType: string;
      parentRunId?: string;
      traceId?: string;
    }> = [];

    const mockClient = {
      tracingMode: "langsmith",
      createRun: (run: {
        id: string;
        name: string;
        run_type: string;
        parent_run_id?: string;
        trace_id?: string;
      }) => {
        createdRuns.push({
          id: run.id,
          name: run.name,
          runType: run.run_type,
          ...(run.parent_run_id ? { parentRunId: run.parent_run_id } : {}),
          ...(run.trace_id ? { traceId: run.trace_id } : {}),
        });
        return Promise.resolve();
      },
      updateRun: () => Promise.resolve(),
      awaitPendingTraceBatches: () => Promise.resolve(),
    } as unknown as Client;

    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("episode.episode-planner.v1", { title: "Beacon Night" });

    const GraphState = Annotation.Root({
      title: Annotation<string>(),
      approved: Annotation<boolean>(),
    });

    const compiled = new StateGraph(GraphState)
      .addNode("planEpisode", async () => {
        const res = await chat.generateStructured({
          promptId: "episode.episode-planner.v1",
          promptVersion: "v1",
          systemPrompt: "sys",
          userPrompt: "plan",
          schema: z.object({ title: z.string() }),
          schemaName: "Plan",
        });
        return { title: res.data.title };
      })
      .addNode("awaitHumanReview", () => {
        const decision = interrupt<{ prompt: string }, { approve: boolean }>({
          prompt: "Approve?",
        });
        return { approved: decision.approve };
      })
      .addEdge(START, "planEpisode")
      .addEdge("planEpisode", "awaitHumanReview")
      .addEdge("awaitHumanReview", END)
      .compile({ checkpointer: new MemorySaver() });

    const baseRun = {
      id: "run-wf-1",
      userId: "user-1",
      universeId: "uni-1",
      episodeId: "ep-1",
      threadId: "thread-wf-1",
      input: {},
    };

    const startRes = await traceWorkflowExecution(
      {
        workflowType: "episode",
        graphName: "EpisodeGenerationGraph",
        run: baseRun,
        action: "start",
        provider: chat.providerName,
        model: chat.modelName,
        langsmith: { client: mockClient, tracingEnabled: true },
      },
      async (config) => {
        await compiled.invoke({ title: "", approved: false }, config);
        return { status: "awaiting_review", checkpointRef: baseRun.threadId };
      },
    );

    const resumeRes = await traceWorkflowExecution(
      {
        workflowType: "episode",
        graphName: "EpisodeGenerationGraph",
        run: baseRun,
        action: "resume",
        resumeData: { approve: true },
        provider: chat.providerName,
        model: chat.modelName,
        langsmith: { client: mockClient, tracingEnabled: true },
      },
      async (config) => {
        const out = await compiled.invoke(new Command({ resume: { approve: true } }), config);
        return { status: out.approved ? "approved" : "rejected", checkpointRef: baseRun.threadId };
      },
    );

    expect(startRes.status).toBe("awaiting_review");
    expect(resumeRes.status).toBe("approved");

    await new Promise((resolve) => setTimeout(resolve, 50));

    const workflowRoots = createdRuns.filter((r) => r.name === "workflow.episode");
    expect(workflowRoots).toHaveLength(2);

    const startRoot = workflowRoots[0];
    const startGraph = createdRuns.find((r) => r.name === "EpisodeGenerationGraph.start");
    const planNode = createdRuns.find((r) => r.name === "planEpisode");
    const llmCall = createdRuns.find((r) => r.name === "ChatModel.generateStructured");

    expect(startGraph?.parentRunId).toBe(startRoot?.id);
    expect(planNode?.parentRunId).toBe(startGraph?.id);
    expect(llmCall?.parentRunId).toBe(planNode?.id);
    expect(llmCall?.traceId).toBe(startRoot?.traceId);

    const resumeGraph = createdRuns.find((r) => r.name === "EpisodeGenerationGraph.resume");
    expect(resumeGraph?.parentRunId).toBe(workflowRoots[1]?.id);
  });
});
