import type {
  GitWorkspaceAddWorktreeRequest,
  GitWorkspaceBranchDeletePlan,
  GitWorkspaceBranchDeletePlanRequest,
  GitWorkspaceHistory,
  GitWorkspaceHistoryRequest,
  GitWorkspaceCommitReview,
  GitWorkspaceCommitReviewRequest,
  GitWorkspaceBlame,
  GitWorkspaceBlameRequest,
  GitWorkspaceMutationRequest,
  GitWorkspaceRemoveWorktreeRequest,
  GitWorkspaceRequest,
  GitWorkspaceRebasePlan,
  GitWorkspaceRebasePlanRequest,
  GitWorkspaceReview,
  GitWorkspaceReviewRequest,
  GitWorkspaceSnapshot,
  GitWorkspaceWorktreesSnapshot,
} from "@ide/contracts";

/** Explicit local Git actions. Implementations never save editor buffers. */
export interface GitWorkspacePort {
  branchDeletePlan?(
    request: GitWorkspaceBranchDeletePlanRequest,
  ): Promise<GitWorkspaceBranchDeletePlan>;
  history?(request: GitWorkspaceHistoryRequest): Promise<GitWorkspaceHistory>;
  commitReview?(request: GitWorkspaceCommitReviewRequest): Promise<GitWorkspaceCommitReview>;
  rebasePlan?(request: GitWorkspaceRebasePlanRequest): Promise<GitWorkspaceRebasePlan>;
  blame?(request: GitWorkspaceBlameRequest): Promise<GitWorkspaceBlame>;
  worktrees?(request: GitWorkspaceRequest): Promise<GitWorkspaceWorktreesSnapshot>;
  addWorktree?(request: GitWorkspaceAddWorktreeRequest): Promise<GitWorkspaceWorktreesSnapshot>;
  removeWorktree?(
    request: GitWorkspaceRemoveWorktreeRequest,
  ): Promise<GitWorkspaceWorktreesSnapshot>;
  inspect(request: GitWorkspaceRequest): Promise<GitWorkspaceSnapshot>;
  review(request: GitWorkspaceReviewRequest): Promise<GitWorkspaceReview>;
  mutate(request: GitWorkspaceMutationRequest): Promise<GitWorkspaceSnapshot>;
}
