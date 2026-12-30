import { useId } from 'react';

import { Field, inputClass } from '../../../components/form';
import { t, type MessageKey } from '../../../i18n';
import type { FieldErrors } from '../validate';
import { FORM_GRID, THIRD, TWO_THIRDS } from './formGrid';
import { KINDS, needsPassword, takesPassword } from './kinds';
import type { ConnectionMethod, LimitKey, ProjectForm, TextKey } from './projectInput';

export type FormErrors = FieldErrors<TextKey | LimitKey>;

interface InputProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

export interface Binding {
  form: ProjectForm;
  change: (part: Partial<ProjectForm>) => void;
}

/** The input of one form key; `ltr` for what is typed in Latin letters or digits. */
export function textInput(
  { form, change }: Binding,
  key: TextKey | LimitKey,
  ltr: boolean,
  extra: { type?: string; placeholder?: string; autoFocus?: boolean; disabled?: boolean } = {},
) {
  return (props: InputProps) => (
    <input
      {...props}
      type={extra.type ?? 'text'}
      placeholder={extra.placeholder}
      autoFocus={extra.autoFocus}
      disabled={extra.disabled}
      dir={ltr ? 'ltr' : undefined}
      autoComplete={extra.type === 'password' ? 'new-password' : 'off'}
      spellCheck={false}
      value={form[key]}
      onChange={(event) => change({ [key]: event.target.value })}
      className={`${inputClass} disabled:cursor-not-allowed disabled:bg-panel-2 ${ltr ? 'tabular-nums rtl:text-end' : ''}`}
    />
  );
}

interface ConnectionFieldsProps extends Binding {
  errors: FormErrors;
  /** The project already stores a password, which the server never sends back. */
  hasPassword: boolean;
  /** The address changed since the password was saved, so the field must be filled in again. */
  passwordNeeded: boolean;
  /** There is no such database yet, so no password is missing from it. */
  adding: boolean;
}

/** What to say before saving, where it deletes the password that is stored. */
function passwordLoss({ method, kind, port }: ProjectForm): MessageKey | undefined {
  if (method === 'env') return 'projects.method_env_drops';
  return takesPassword(kind, port) ? undefined : 'projects.password_port_drops';
}

/** How the project reaches its database: a choice of method, then only the fields that method needs. */
export function ConnectionFields({ form, change, errors, hasPassword, passwordNeeded, adding }: ConnectionFieldsProps) {
  const binding = { form, change };
  const onScreen = form.method === 'screen';
  const { urlHint, dbName } = KINDS[form.kind];
  const lost = hasPassword && passwordLoss(form);
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 border-t border-grid p-0 pt-3.5">
      <legend className="sr-only">{t('projects.connection')}</legend>
      <MethodChoice {...binding} />
      <div className={FORM_GRID}>
        {onScreen ? (
          <HostFields {...binding} errors={errors} />
        ) : (
          <div className={TWO_THIRDS}>
            <Field
              label={t('projects.env_url_key')}
              hint={t(urlHint)}
              error={errors.env_url_key}
            >
              {textInput(binding, 'env_url_key', true)}
            </Field>
          </div>
        )}
        {dbName !== null && (
          <div className={THIRD}>
            <Field label={t(dbName.label)} hint={dbName.hint && t(dbName.hint)} error={errors.db_name}>
              {textInput(binding, 'db_name', true)}
            </Field>
          </div>
        )}
        {onScreen && (
          <>
            <div className={THIRD}>
              <Field label={t('projects.user')} hint={t('projects.user_hint')} error={errors.user}>
                {textInput(binding, 'user', true)}
              </Field>
            </div>
            <div className={THIRD}>
              <PasswordField {...binding} error={errors.password} saved={hasPassword} needed={passwordNeeded} adding={adding} />
            </div>
          </>
        )}
      </div>
      {lost && <p className="text-label text-warn">{t(lost)}</p>}
    </fieldset>
  );
}

/** Inside a container these names are the container itself, not the machine it runs on. */
const THIS_MACHINE = /^(localhost|127\.0\.0\.1|::1)$/i;

function HostFields({ errors, ...binding }: Binding & { errors: FormErrors }) {
  return (
    <>
      <div className="col-span-2 phone:col-span-8">
        <Field
          label={t('projects.host')}
          hint={THIS_MACHINE.test(binding.form.host.trim()) ? t('projects.host_docker_hint') : undefined}
          error={errors.host}
        >
          {textInput(binding, 'host', true, { placeholder: 'db.example.com' })}
        </Field>
      </div>
      <div className="phone:col-span-4">
        <Field label={t('projects.port')} error={errors.port}>
          {textInput(binding, 'port', true)}
        </Field>
      </div>
    </>
  );
}

interface PasswordFieldProps extends Binding {
  error: MessageKey | undefined;
  saved: boolean;
  /** The saved one belongs to another address. */
  needed: boolean;
  adding: boolean;
}

/** What is said under the field before anything is wrong with it. */
function passwordHint({ form, saved, needed, adding }: PasswordFieldProps): MessageKey | undefined {
  if (!takesPassword(form.kind, form.port)) return 'projects.password_port_hint';
  if (needed) return 'projects.password_new_address';
  if (!needsPassword(form.kind)) return 'projects.password_optional';
  // The database is there and has none, so it does not run.
  return adding || saved ? undefined : 'projects.password_missing_hint';
}

function PasswordField(props: PasswordFieldProps) {
  const { form, saved, needed, error } = props;
  const hint = passwordHint(props);
  const taken = takesPassword(form.kind, form.port);
  return (
    <Field label={t('projects.password')} hint={hint && t(hint)} error={error}>
      {textInput(props, 'password', true, {
        type: 'password',
        placeholder: saved && taken && !needed ? t('projects.password_kept') : undefined,
        disabled: !taken,
      })}
    </Field>
  );
}

const METHODS: readonly { value: ConnectionMethod; label: MessageKey }[] = [
  { value: 'screen', label: 'projects.method_screen' },
  { value: 'env', label: 'projects.method_env' },
];

function MethodChoice({ form, change }: Binding) {
  const groupName = useId();
  const { port, note } = KINDS[form.kind];
  const refused = port === null;
  return (
    <div>
      <div className="flex flex-wrap gap-x-7">
        {METHODS.map((option) => (
          <label key={option.value} className="flex min-h-control items-center gap-2.5 text-control has-disabled:text-muted">
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={form.method === option.value}
              disabled={option.value === 'screen' && refused}
              onChange={() => change({ method: option.value })}
              className="size-4 shrink-0 accent-accent"
            />
            {t(option.label)}
          </label>
        ))}
      </div>
      {/* The variable's own field says where its URL is kept. */}
      {(refused || form.method === 'screen') && <p className="text-label text-muted text-pretty">{t(note)}</p>}
    </div>
  );
}
