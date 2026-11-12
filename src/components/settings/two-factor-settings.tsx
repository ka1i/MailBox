"use client";
import { useActionState, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  beginTwoFactorAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  regenerateRecoveryCodesAction,
  type SettingsState,
} from "@/lib/auth/account-actions";
import { FormFeedback } from "./form-feedback";
import { SensitiveForm } from "./sensitive-form";
import { notifyRecoveryBatchChanged, RecoveryCodes } from "./recovery-codes";
type FeedbackState = Pick<SettingsState, "error" | "success">;
type RecoveryAction = (
  action: () => Promise<SettingsState>,
) => Promise<void>;

function EnableTwoFactor({
  runRecoveryAction,
  clearFeedback,
  onRestart,
}: {
  runRecoveryAction: RecoveryAction;
  onRestart: () => void;
  clearFeedback: () => void;
}) {
  const [state, action, pending] = useActionState(
    (previous: SettingsState, data: FormData) => {
      clearFeedback();
      return beginTwoFactorAction(previous, data);
    },
    {},
  );
  const [, confirmAction, confirming] = useActionState(
    (_previous: void, data: FormData) =>
      runRecoveryAction(() => confirmTwoFactorAction({}, data)),
    undefined,
  );
  return (
    <div className="w-full max-w-[560px] space-y-5">
      {!state.enrollment ? (
        <SensitiveForm action={action}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="enroll-password">当前密码</FieldLabel>
              <Input
                id="enroll-password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="请输入当前密码"
                required
                maxLength={128}
              />
            </Field>
            <FormFeedback state={state} />
            <Button type="submit" disabled={pending}>
              {pending ? "正在生成…" : "设置两步验证"}
            </Button>
          </FieldGroup>
        </SensitiveForm>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            用身份验证器扫描二维码，再输入当前验证码。配置在 10 分钟后过期。
          </p>
          <Image
            src={state.enrollment.qr}
            alt="两步验证二维码"
            width={200}
            height={200}
            unoptimized
            className="rounded-lg"
          />
          <details className="text-sm">
            <summary className="cursor-pointer">无法扫码？手动输入密钥</summary>
            <code className="mt-2 block break-all rounded bg-muted p-3 select-all">
              {state.enrollment.secret}
            </code>
          </details>
          <SensitiveForm action={confirmAction}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="enroll-code">验证码</FieldLabel>
                <Input
                  id="enroll-code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="请输入 6 位验证码"
                  pattern="[0-9]{6}"
                  required
                  maxLength={6}
                />
              </Field>
              <Button type="submit" disabled={confirming}>
                {confirming ? "正在验证…" : "验证并开启"}
              </Button>
            </FieldGroup>
          </SensitiveForm>
          <Button
            type="button"
            variant="outline"
            disabled={confirming}
            onClick={onRestart}
          >
            重新配置
          </Button>
        </>
      )}
    </div>
  );
}
type TwoFactorOperation = "disable" | "regenerate";

function ManageTwoFactor({
  remaining,
  clearFeedback,
  runRecoveryAction,
}: {
  remaining: number;
  clearFeedback: () => void;
  runRecoveryAction: RecoveryAction;
}) {
  const [operation, setOperation] = useState<TwoFactorOperation | null>(null);
  async function submit(data: FormData) {
    if (!operation) return;
    const save = operation === "disable" ? disableTwoFactorAction : regenerateRecoveryCodesAction;
    await runRecoveryAction(() => save({}, data));
  }
  function select(next: TwoFactorOperation) {
    clearFeedback();
    setOperation(operation === next ? null : next);
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        已开启 · 剩余 {remaining} 个恢复码
      </p>
      <SensitiveForm action={submit} className="space-y-4">
        <TwoFactorControls operation={operation} onSelect={select} />
      </SensitiveForm>
    </div>
  );
}

function TwoFactorControls({
  operation,
  onSelect,
}: {
  operation: TwoFactorOperation | null;
  onSelect: (operation: TwoFactorOperation) => void;
}) {
  const { pending } = useFormStatus();
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onSelect("regenerate")}
        >
          重新生成恢复码
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onSelect("disable")}
        >
          关闭两步验证
        </Button>
      </div>
      {operation && (
        <FieldGroup key={operation} className="w-full max-w-[560px]">
          <Field>
            <FieldLabel htmlFor="factor-password">当前密码</FieldLabel>
            <Input
              id="factor-password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="请输入当前密码"
              required
              maxLength={128}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="factor-code">验证码或恢复码</FieldLabel>
            <Input
              id="factor-code"
              name="code"
              autoComplete="one-time-code"
              placeholder="请输入验证码或恢复码"
              required
              maxLength={100}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="recovery"
              className="accent-primary"
            />
            使用恢复码
          </label>
          <p className="text-xs text-muted-foreground">
            {operation === "disable"
              ? "关闭后，其他会话将退出，恢复码也将失效。"
              : "重新生成后，所有旧恢复码将失效。"}
          </p>
          <Button type="submit" disabled={pending}>
            {pending
              ? "正在保存…"
              : operation === "disable"
                ? "确认关闭"
                : "生成新恢复码"}
          </Button>
        </FieldGroup>
      )}
    </>
  );
}
export function TwoFactorSettings({
  enabled,
  remaining,
}: {
  enabled: boolean;
  remaining: number;
}) {
  const router = useRouter();
  const [result, setResult] = useState<{
    feedback: FeedbackState;
    batch?: NonNullable<SettingsState["recoveryBatch"]>;
  }>({ feedback: {} });
  const [enrollment, setEnrollment] = useState(0);
  const active = useRef(false);
  const lifetime = useRef(0);
  const clearFeedback = () => setResult((current) => ({ ...current, feedback: {} }));
  const expireBatch = useCallback((id: string) => {
    setResult((current) => current.batch?.id === id
      ? { feedback: { error: "这批恢复码已失效。" } }
      : current);
    router.refresh();
  }, [router]);
  useLayoutEffect(() => {
    active.current = true;
    function clearSecrets() {
      lifetime.current += 1;
      setResult({ feedback: {} });
      setEnrollment((current) => current + 1);
    }
    window.addEventListener("pagehide", clearSecrets);
    return () => {
      active.current = false;
      // Activity preserves state when hiding routes, but one-time secrets must expire.
      clearSecrets();
      window.removeEventListener("pagehide", clearSecrets);
    };
  }, []);
  async function runRecoveryAction(
    action: () => Promise<SettingsState>,
  ): Promise<void> {
    const startedIn = lifetime.current;
    clearFeedback();
    const response = await action();
    if (response.success) notifyRecoveryBatchChanged();
    if (!active.current || lifetime.current !== startedIn) return;
    // Keep one-time codes in this page only. Form action state is sent with later submissions.
    setResult((current) => ({
      feedback: { error: response.error, success: response.success },
      batch: response.success ? response.recoveryBatch : current.batch,
    }));
  }
  return (
    <div className="space-y-4">
      <FormFeedback state={result.feedback} />
      {result.batch && (
        <RecoveryCodes key={result.batch.id} batch={result.batch} onExpired={expireBatch} />
      )}
      {enabled ? (
        <ManageTwoFactor
          remaining={remaining}
          clearFeedback={clearFeedback}
          runRecoveryAction={runRecoveryAction}
        />
      ) : (
        <EnableTwoFactor
          key={`enrollment:${enrollment}`}
          clearFeedback={clearFeedback}
          runRecoveryAction={runRecoveryAction}
          onRestart={() => {
            clearFeedback();
            setEnrollment(enrollment + 1);
          }}
        />
      )}
    </div>
  );
}
