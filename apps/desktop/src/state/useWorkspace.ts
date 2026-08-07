import { useState } from "react";
import type { Platform } from "@hx/shared-types";

export type ToolPanel = "translation" | "profile" | "session" | "ai" | "material";

export interface WorkspaceState {
  selectedPlatform: Platform;
  selectedEnvId: string;
  selectedConversationId: string;
  activePanel: ToolPanel | null;
  sessionConfigOpen: boolean;
  translateConfirmOpen: boolean;
  ttsGenerateOpen: boolean;
  ttsVoiceSampleOpen: boolean;
  composer: string;
  setSelectedPlatform: (p: Platform) => void;
  setSelectedEnvId: (id: string) => void;
  setSelectedConversationId: (id: string) => void;
  togglePanel: (p: ToolPanel) => void;
  closePanel: () => void;
  openSessionConfig: () => void;
  closeSessionConfig: () => void;
  openTranslateConfirm: () => void;
  closeTranslateConfirm: () => void;
  openTtsGenerate: () => void;
  closeTtsGenerate: () => void;
  openTtsVoiceSample: () => void;
  closeTtsVoiceSample: () => void;
  setComposer: (v: string) => void;
}

export interface WorkspaceInit {
  activePanel?: ToolPanel | null;
  sessionConfigOpen?: boolean;
  translateConfirmOpen?: boolean;
  ttsGenerateOpen?: boolean;
  ttsVoiceSampleOpen?: boolean;
  composer?: string;
}

export function useWorkspace(init: WorkspaceInit = {}): WorkspaceState {
  const [selectedPlatform, setSelectedPlatform] = useState<Platform>("whatsapp");
  /** 首次进入无会话时为空；有会话后由 ClientShell 选中真实 env id，避免默认打开 WhatsApp。 */
  const [selectedEnvId, setSelectedEnvId] = useState("");
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [activePanel, setActivePanel] = useState<ToolPanel | null>(init.activePanel ?? null);
  const [sessionConfigOpen, setSessionConfigOpen] = useState(init.sessionConfigOpen ?? false);
  const [translateConfirmOpen, setTranslateConfirmOpen] = useState(init.translateConfirmOpen ?? false);
  const [ttsGenerateOpen, setTtsGenerateOpen] = useState(init.ttsGenerateOpen ?? false);
  const [ttsVoiceSampleOpen, setTtsVoiceSampleOpen] = useState(init.ttsVoiceSampleOpen ?? false);
  const [composer, setComposer] = useState(init.composer ?? "");

  return {
    selectedPlatform,
    selectedEnvId,
    selectedConversationId,
    activePanel,
    sessionConfigOpen,
    translateConfirmOpen,
    ttsGenerateOpen,
    ttsVoiceSampleOpen,
    composer,
    setSelectedPlatform,
    setSelectedEnvId,
    setSelectedConversationId,
    togglePanel: (p) => setActivePanel((cur) => (cur === p ? null : p)),
    closePanel: () => setActivePanel(null),
    openSessionConfig: () => setSessionConfigOpen(true),
    closeSessionConfig: () => setSessionConfigOpen(false),
    openTranslateConfirm: () => setTranslateConfirmOpen(true),
    closeTranslateConfirm: () => setTranslateConfirmOpen(false),
    openTtsGenerate: () => setTtsGenerateOpen(true),
    closeTtsGenerate: () => setTtsGenerateOpen(false),
    openTtsVoiceSample: () => setTtsVoiceSampleOpen(true),
    closeTtsVoiceSample: () => setTtsVoiceSampleOpen(false),
    setComposer
  };
}
