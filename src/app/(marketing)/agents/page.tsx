import type { Metadata } from "next";
import { AgentsListPage } from "@/components/marketing/agents-list-page";

export const metadata: Metadata = {
  title: "AI Agents",
  description: "Browse LogicMate's AI agents: ready-made AI teammates that do real work for your business, running on your own AI key.",
  openGraph: {
    title: "AI Agents — LogicMate",
    description: "AI agents that do real work for your business, running on your own AI key.",
    url: "https://www.logicmate.io/agents",
  },
};

export default function AgentsPage() {
  return <AgentsListPage />;
}