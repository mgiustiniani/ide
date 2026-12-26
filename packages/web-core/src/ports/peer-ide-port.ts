import type {
  PeerDeployApproval,
  PeerDeployManifest,
  PeerDeployPlan,
  PeerDeployResult,
  PeerIdentity,
  PeerPairingChallenge,
  PeerPairingRequest,
  PeerPairingResult,
  PeerSharedViewDescriptor,
  PeerSharedViewSnapshot,
} from "@ide/contracts";

/**
 * Authenticated peer pairing and revocation boundary (ADR 0047).
 * mDNS discovery never grants pairing or authority by itself.
 */
export interface PeerPairingPort {
  listPeers(): Promise<readonly PeerIdentity[]>;
  createPairingChallenge(): Promise<PeerPairingChallenge>;
  requestPairing(request: PeerPairingRequest): Promise<PeerPairingResult>;
  revokePeer(peerId: string): Promise<void>;
}

/**
 * Transport-agnostic sharing of selected IDE views across paired peers.
 * Snapshots carry explicit `connectionState` (`connected` | `stale` | `disconnected`).
 */
export interface PeerRemoteViewPort {
  listSharedViews(peerId: string): Promise<readonly PeerSharedViewDescriptor[]>;
  subscribeView<TPayload = unknown>(
    peerId: string,
    viewId: string,
    onSnapshot: (snapshot: PeerSharedViewSnapshot<TPayload>) => void,
  ): () => void;
}

/**
 * Two-phase digest-verified artifact deployment from a development peer
 * (e.g. Linux) to a target-runtime peer (e.g. Windows game modding host).
 */
export interface PeerDeployPort {
  planDeploy(peerId: string, manifest: PeerDeployManifest): Promise<PeerDeployPlan>;
  applyDeploy(peerId: string, approval: PeerDeployApproval): Promise<PeerDeployResult>;
  cancelDeploy(peerId: string, planId: string): Promise<void>;
}
