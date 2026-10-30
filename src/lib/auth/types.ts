export type AuthUser = { id: string; username: string };

export type AuthFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"username" | "password" | "confirmPassword", string>>;
};
