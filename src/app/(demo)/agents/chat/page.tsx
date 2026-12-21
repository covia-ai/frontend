import { AgentChat } from "@/components/agent-chat/AgentChat";
import { ContentLayout } from "@/components/admin-panel/content-layout";

export default async function AgentChatPage({
  searchParams,
}: {
  searchParams: Promise<{ agentId?: string }>;
}) {
  const { agentId } = await searchParams;

  return (
    <ContentLayout>
      <AgentChat initialAgentId={agentId} />
    </ContentLayout>
  );
}
