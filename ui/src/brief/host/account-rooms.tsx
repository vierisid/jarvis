import React, { useSyncExternalStore } from 'react';
import type { LibraryEntry } from '../../v2/rooms/workflows/useLibrary';
import type { BriefRoomRegistry, BriefShellPort } from '../contracts';
import { BRIEF_ROOMS } from '../rooms/registry';
import { ProfileController } from '../account/profile/controller';
import { ProfileWorkspace } from '../account/profile/ProfileWorkspace';
import { guardProfileNavigation } from '../account/profile/navigation';
import { createProfilePort } from '../account/profile/adapter';
import { SettingsController } from '../account/settings/controller';
import { SettingsWorkspace } from '../account/settings/SettingsWorkspace';
import { AppSettings } from '../account/settings/AppSettings';
import { PermissionsGroup, SetupGroup } from '../account/settings/GeneralExtras';
import { DesktopControl } from '../authority/DesktopControl';
import { createSettingsPort } from '../account/settings/adapter';
import { DESTINATIONS, type SettingsDestination } from '../account/settings/model';
import { AuthorityController } from '../authority/controller';
import { AuthorityWorkspace } from '../authority/AuthorityWorkspace';
import { AuthorityAdvanced } from '../authority/AuthorityAdvanced';
import { AiWorkspace } from '../account/ai/AiWorkspace';
import { UsageGroup } from '../account/billing/UsageGroup';
import { AuthorityHistory } from '../authority/AuthorityHistory';
import { AuthorityLive } from '../authority/live';
import { ActivityWorkspace } from '../activity/ActivityWorkspace';
import { createAuthorityPort } from '../authority/adapter';
import { ConnectionsController } from '../connections/controller';
import { ConnectedWorkspace, type ConnectionsAiSummary, type ConnectionsLibraryPort } from '../connections/ConnectedWorkspace';
import { createF22ConnectionsPort } from '../connections/f22-adapter';
import { createSetupCall } from '../connections/setup-calls';
import type { DestinationId } from '../navigation/destinations';
import type { BriefConnection } from '../../../../src/brief/contracts';
import type { HostTransport } from './http';

export interface AccountHost {
  scopeId: string; transport: HostTransport; capabilities(): unknown;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  navigate(destination: DestinationId, signal?: AbortSignal): Promise<{ state: 'opened' | 'unavailable' }>;
  replayTutorial(): Promise<{ state: 'replayed' | 'unknown' | 'unavailable' }>;
  deviceDetails(identity: BriefConnection): import('../connections/model').ConnectionItem['device'];
}
export function createAccountRooms(host: AccountHost) {
  const { scopeId, transport } = host;
  // #1136's F-23 adapters own the Profile and Settings wire contract.
  const destination = (id: SettingsDestination) => async () => {
    if ((await host.navigate(id)).state !== 'opened') throw new Error('Destination unavailable');
  };
  const profile = new ProfileController(createProfilePort(scopeId, { request: transport.request, canWrite: true }));
  const settings = new SettingsController(createSettingsPort(scopeId, { request: transport.request, canWrite: true,
    destinations: Object.fromEntries(DESTINATIONS.map(id => [id, destination(id)])), replayTutorial: host.replayTutorial }));
  const authority = new AuthorityController(createAuthorityPort(scopeId, { request: transport.request, canWrite: true,
    destinations: { 'advanced-authority': true, 'emergency-controls': true }, navigate: host.navigate }));
  const connections = new ConnectionsController(createF22ConnectionsPort(scopeId, () => transport.json('/api/brief/connections'), host.deviceDetails));
  const setupCall = createSetupCall(transport.request);
  const base = () => ({ source: 'live' as const, scopeId, capabilities: host.capabilities() });
  const library: ConnectionsLibraryPort = {
    read: async () => {
      const response = await transport.request('/api/workflows/pieces/library');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as { managed: boolean; entries: LibraryEntry[] };
    },
    install: async (id) => {
      const response = await transport.request(`/api/workflows/pieces/library/${encodeURIComponent(id)}/install`, { method: 'POST' });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        return { ok: false, message: body.error ?? `HTTP ${response.status}` };
      }
      const body = (await response.json().catch(() => ({}))) as { catalogRefreshFailed?: boolean; catalogRefreshError?: string };
      if (body.catalogRefreshFailed) {
        return { ok: true, partial: true, message: `Installed; restart daemon to complete setup (${body.catalogRefreshError ?? 'metadata extract failed'})` };
      }
      return { ok: true, message: 'Installed' };
    },
    uninstall: async (id) => {
      const response = await transport.request(`/api/workflows/pieces/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const body = (await response.json().catch(() => ({}))) as { error?: string; warning?: string };
      return response.ok ? { ok: true, message: body.warning ?? '' } : { ok: false, message: body.error ?? `HTTP ${response.status}` };
    },
  };
  const ConnectedRoomBody = ({ shell }: { shell: BriefShellPort }) => {
    const settingsState = useSyncExternalStore(settings.subscribe, settings.snapshot, settings.snapshot);
    const aiState = settingsState.ai;
    const ai: ConnectionsAiSummary | null =
      aiState === null || aiState === 'error'
        ? null
        : aiState.state === 'managed'
          ? {
              title: 'Pillow AI',
              detail: aiState.model ? `Included with your plan. Model: ${aiState.model}.` : 'Included with your plan. Nothing to set up.',
            }
          : aiState.state === 'missing'
            ? {
                title: aiState.provider ?? 'No AI provider',
                detail: 'Pillow can’t reach your AI provider. Update your key in Settings.',
                warn: true,
              }
            : {
                title: aiState.provider,
                detail: `Model: ${aiState.model}`,
              };
    return (
      <ConnectedWorkspace
        shell={shell}
        binding={{
          ...base(),
          controller: connections,
          library,
          ai,
          call: setupCall,
        }}
      />
    );
  };
  // On a hosted plan the AI is included, so the page says so and offers nothing to set up.
  const AiRoomBody = () => {
    const ai = useSyncExternalStore(settings.subscribe, settings.snapshot, settings.snapshot).ai;
    React.useEffect(() => { void settings.refresh(); }, []);
    return <AiWorkspace managed={ai !== null && ai !== 'error' && ai.state === 'managed' ? { model: ai.model ?? undefined } : null} usage={<UsageGroup />} />;
  };
  const rooms: BriefRoomRegistry = {
    profile: { ...BRIEF_ROOMS.profile, Body: ({ shell }) => <ProfileWorkspace shell={shell} binding={{ ...base(), controller: profile }}
      setup={<SettingsWorkspace shell={shell} binding={{ ...base(), controller: settings }} part="setup" />} /> },
    settings: { ...BRIEF_ROOMS.settings, Body: ({ shell }) => <SettingsWorkspace shell={shell} binding={{ ...base(), controller: settings }} computer={<><AppSettings /><PermissionsGroup /><SetupGroup /></>} /> },
    authority: { ...BRIEF_ROOMS.authority, Body: ({ shell }) => <AuthorityLive><AuthorityWorkspace shell={shell} binding={{ ...base(), controller: authority }} pause={<AuthorityAdvanced part="pause" />} advanced={<><AuthorityAdvanced part="rules" /><AuthorityHistory /></>} computer={<DesktopControl />} /></AuthorityLive> },
    'connected-workspace': { ...BRIEF_ROOMS['connected-workspace'], Body: ConnectedRoomBody },
    billing: BRIEF_ROOMS.billing,
    ai: { ...BRIEF_ROOMS.ai, Body: AiRoomBody },
    activity: { ...BRIEF_ROOMS.activity, Body: () => <ActivityWorkspace /> },
  };
  return { rooms, profile, settings, authority, connections, guardShell: (shell: BriefShellPort) => guardProfileNavigation(shell, profile),
    retire() { profile.retire(); settings.retire(); authority.retire(); connections.retire(); } };
}
