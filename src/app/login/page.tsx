import { Brand } from "@/components/shelf-ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  return (
    <div className="mx-auto grid min-h-[80svh] w-full max-w-sm content-center gap-6">
      <div className="flex justify-center">
        <Brand />
      </div>
      <Card className="gap-6 p-6 shadow-none">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl leading-tight tracking-tight">Sign in</h1>
          <p className="text-sm leading-5 text-muted-foreground">
            Check your shelves and see what needs restocking.
          </p>
        </div>
        <form method="post" action="/api/session" className="grid gap-4">
          <input type="hidden" name="next" value={next ?? "/"} />
          <Label className="grid gap-2 text-base leading-6">
            Username
            <Input
              name="username"
              required
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
            />
          </Label>
          <Label className="grid gap-2 text-base leading-6">
            Password
            <Input
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </Label>
          {error && (
            <p role="alert" className="text-sm leading-5 text-destructive">
              That username or password is not right. Try again.
            </p>
          )}
          <Button className="w-full">Sign in</Button>
        </form>
      </Card>
    </div>
  );
}
