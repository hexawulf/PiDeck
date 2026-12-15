import React, { useState } from 'react';
import { useForm, SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from "zod/mini";
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardFooter, CardHeader } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth'; // Corrected import
import { ShieldCheck, ShieldAlert, Loader2 } from 'lucide-react';

const passwordChangeFormSchema = z.object({
  currentPassword: z.string().check(z.minLength(1, { message: "Current password is required." })),
  newPassword: z.string().check(z.minLength(8, { message: "Password must be at least 8 characters long." }), z.regex(/[a-z]/, { message: "Password must contain at least one lowercase letter." }), z.regex(/[A-Z]/, { message: "Password must contain at least one uppercase letter." }), z.regex(/[0-9]/, { message: "Password must contain at least one number." }), z.regex(/[^a-zA-Z0-9]/, { message: "Password must contain at least one special character." })),
  confirmNewPassword: z.string().check(z.minLength(1, { message: "Please confirm your new password." })),
}).check(z.refine(data => data.newPassword === data.confirmNewPassword, {
  error: "New passwords do not match.",
  path: ["confirmNewPassword"],
}));

type PasswordChangeFormValues = z.infer<typeof passwordChangeFormSchema>;

interface SettingsMessage {
  type: 'success' | 'error';
  text: string;
}

const SettingsPanel: React.FC = () => {
  const { changePassword, isChangingPassword, changePasswordError } = useAuth();
  const [message, setMessage] = useState<SettingsMessage | null>(null);

  const { register, handleSubmit, formState: { errors }, reset } = useForm<PasswordChangeFormValues>({
    resolver: zodResolver(passwordChangeFormSchema),
  });

  const onSubmit: SubmitHandler<PasswordChangeFormValues> = async (formData) => {
    setMessage(null);
    try {
      // The changePassword mutation expects an object with currentPassword, newPassword, confirmNewPassword
      await changePassword({
        currentPassword: formData.currentPassword,
        newPassword: formData.newPassword,
        confirmNewPassword: formData.confirmNewPassword // Pass for backend Zod check consistency
      });
      setMessage({ type: 'success', text: 'Password changed successfully!' });
      reset();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to change password. Please try again.';
      setMessage({ type: 'error', text: msg });
    }
    // isChangingPassword is handled by useAuth hook now
  };

  const displayedMessage =
    message ?? (changePasswordError ? { type: 'error' as const, text: changePasswordError } : null);

  return (
    <Card className="mx-auto w-full max-w-3xl border-pi-border bg-pi-card">
      <CardHeader>
        <h2 className="pi-text text-2xl font-semibold leading-none tracking-tight">Change Password</h2>
        <CardDescription className="pi-text-muted">
          Update your account password. Choose a strong, unique password.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="max-w-md space-y-6">
          {displayedMessage && (
            <Alert variant={displayedMessage.type === 'error' ? 'destructive' : 'default'} className={displayedMessage.type === 'success' ? 'border-green-500 text-green-700 dark:border-green-600 dark:text-green-400' : ''}>
              {displayedMessage.type === 'success' ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
              <AlertTitle>{displayedMessage.type === 'success' ? 'Success' : 'Error'}</AlertTitle>
              <AlertDescription>{displayedMessage.text}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="currentPassword" className="text-pi-text">Current Password</Label>
            <Input
              id="currentPassword"
              type="password"
              {...register("currentPassword")}
              className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
              autoComplete="current-password"
            />
            {errors.currentPassword && <p className="text-sm text-pi-error">{errors.currentPassword.message}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="newPassword" className="text-pi-text">New Password</Label>
            <Input
              id="newPassword"
              type="password"
              {...register("newPassword")}
              className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
              autoComplete="new-password"
            />
            {errors.newPassword && <p className="text-sm text-pi-error">{errors.newPassword.message}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmNewPassword" className="text-pi-text">Confirm New Password</Label>
            <Input
              id="confirmNewPassword"
              type="password"
              {...register("confirmNewPassword")}
              className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
              autoComplete="new-password"
            />
            {errors.confirmNewPassword && <p className="text-sm text-pi-error">{errors.confirmNewPassword.message}</p>}
          </div>

          <Button type="submit" className="w-full bg-pi-accent hover:bg-pi-accent-hover text-pi-on-accent" disabled={isChangingPassword}>
            {isChangingPassword ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Changing...
              </>
            ) : (
              'Change Password'
            )}
          </Button>
        </form>
      </CardContent>
      <CardFooter>
        <p className="max-w-md text-xs pi-text-muted">
          Ensure your new password is at least 8 characters long and includes uppercase, lowercase, number, and special characters.
        </p>
      </CardFooter>
    </Card>
  );
};

export default SettingsPanel;
