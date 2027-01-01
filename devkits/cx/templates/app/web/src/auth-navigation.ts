import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast, useAuth } from "@codexsun/ui/web";

/** Sign-out clears the previous user's cache and replaces the current desk address. */
export function useAppSignOut() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    try {
      if (!(await auth.signOut())) return;
      queryClient.clear();
      await navigate({ to: "/login" as never, replace: true });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Sign-out failed. Please try again.");
    }
  };
}
