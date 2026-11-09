import type { SettingsState } from "@/lib/auth/account-actions";
export function FormFeedback({ state }: { state: SettingsState }) {
  return (
    <>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="text-sm text-muted-foreground">
          {state.success}
        </p>
      )}
    </>
  );
}
