import { useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

/** A password field with an eye button that shows or hides what was typed. Other props (aria-describedby from Field,
 *  autoComplete, minLength…) go to the input. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<typeof Input>, 'type'>) {
  const { t } = usePrefs()
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <Input {...props} type={shown ? 'text' : 'password'} dir="ltr" className={cn('pe-10', className)} />
      <Button type="button" variant="ghost" size="icon-sm" aria-pressed={shown}
        aria-label={t(shown ? 'auth.hidePassword' : 'auth.showPassword')}
        className="absolute end-1 top-1/2 -translate-y-1/2 text-muted-foreground" onClick={() => setShown(!shown)}>
        {shown ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  )
}
