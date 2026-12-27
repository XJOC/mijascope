import type { IdentityInput } from '../src/api/identity';
import type { FolderFields, NewUser, ProjectFields, RoleInput, SignInSettings, User, UserUpdate } from '../src/api/types';
import { checkColors } from '../src/features/identity/derive';
import { schema } from '../demo/data';
import { next, state } from './state';

function roles() {
  return state.roles.map(r => ({ ...r, users: state.users.filter(u => u.role_id === r.id).length }));
}

const signIn: SignInSettings = {
  auto_create: false, domains: [], domains_from_env: false, oidc_configured: false, oidc_google: false,
  password_enabled: false, provider_from_env: false, google_verified: false, has_password: false, callback_url: '',
};

export function adminRead(path: string) {
  switch (path) {
    case '/admin/projects': return state.projects;
    case '/admin/folders': return state.folders;
    case '/admin/roles': return roles();
    case '/admin/users': return state.users;
    case '/admin/sign-in': return signIn;
    case '/admin/mail': return { configured: false };
    case '/admin/query-logs': return { runs: [], total: 0, next_cursor: null };
    case '/admin/query-logs/groups': return { groups: [], facets: { user: [], project: [], source: {}, status: {} } };
    case '/admin/trash': return { items: state.trash, truncated: false };
    case '/admin/alerts': case '/admin/schedules': case '/admin/public-links':
    case '/catalog/models': case '/catalog/questions': case '/catalog/metrics': return [];
    case '/admin/projects/1/fields': return { state: 'legacy', revision: 1, roles: roles().filter(r => !r.is_admin)
      .map(r => ({ ...r, mode: r.databases.some(d => d.project_id === 1) ? 'all' : 'none' })) };
    case '/admin/projects/1/fields/catalog': return { tables: schema.tables.map(t => ({
      name: t.name, columns: t.columns.map(c => ({ name: c.name, column_type: c.type })),
    })) };
  }
  if (/^\/admin\/assistant\/(link|policies\/\d+)$/.test(path)) return null;
  if (/^\/admin\/folders\/\d+\/viewers$/.test(path)) {
    return { user_ids: state.users.filter(u => u.is_active).map(u => u.id) };
  }
  return undefined;
}

function folders(id: number, method: string, body: FolderFields) {
  const current = state.folders.find(f => f.id === id);
  if (method === 'DELETE') {
    if (state.folders.some(f => f.parent_id === id) || [...state.dashboards, ...state.saved].some(b => b.folder_id === id)) {
      throw Error('conflict');
    }
    state.folders = state.folders.filter(f => f.id !== id);
    return null;
  }
  let parent = body.parent_id;
  while (parent !== null) {
    if (parent === id) throw Error('invalid_input');
    parent = state.folders.find(f => f.id === parent)?.parent_id ?? null;
  }
  if (current) return Object.assign(current, body);
  const folder = { ...body, id: next() };
  state.folders.push(folder);
  return folder;
}

function user(id: number, body: NewUser & UserUpdate) {
  const role = state.roles.find(r => r.id === body.role_id);
  if (id === 1 || !role) throw Error('invalid_input');
  const person = state.users.find(u => u.id === id);
  const access = { role_id: role.id, role: role.is_admin ? 'admin' as const : 'viewer' as const };
  if (person) return Object.assign(person, access, { is_active: body.is_active });
  if (state.users.some(u => u.email === body.email)) throw Error('conflict');
  const created: User = { id: next(), name: body.name, email: body.email, ...access,
    is_active: true, is_linked: false, has_password: false, joined_by_sign_in: false };
  state.users.push(created);
  return created;
}

function role(id: number, method: string, body: RoleInput) {
  if (id === 1) throw Error('invalid_input');
  if (method === 'DELETE') {
    if (state.users.some(u => u.role_id === id)) throw Error('conflict');
    state.roles = state.roles.filter(r => r.id !== id);
    return null;
  }
  const found = state.roles.find(r => r.id === id);
  if (found) return Object.assign(found, body);
  const created = { ...body, id: next(), is_admin: false, users: 0 };
  state.roles.push(created);
  return created;
}

function identity(input: IdentityInput) {
  const colors = checkColors(input.primary_color, input.second_color, input.chart_mode);
  if ('error' in colors) throw Error(colors.error);
  return Object.assign(state.identity, input, { tokens: colors.tokens });
}

export function adminWrite(path: string, method: string, input: unknown) {
  const id = Number(path.split('/')[3] ?? 0);
  if (path === '/admin/settings') return Object.assign(state.settings, input);
  if (path === '/admin/identity') return identity(input as IdentityInput);
  if (/^\/admin\/folders(\/\d+)?$/.test(path)) return folders(id, method, input as FolderFields);
  if (/^\/admin\/roles(\/\d+)?$/.test(path)) return role(id, method, input as RoleInput);
  if (/^\/admin\/users(\/\d+)?$/.test(path)) return user(id, input as NewUser & UserUpdate);
  if (path === '/admin/projects/1' && method === 'PUT') {
    const { name, is_active } = input as ProjectFields;
    const sample = state.projects[0];
    if (sample) return Object.assign(sample, { name, is_active });
  }
  if (path.startsWith('/admin/projects/1/labels/')) {
    const label = state.labels.tables.find(t => t.name === decodeURIComponent(path.split('/').at(-1) ?? ''));
    if (label) return Object.assign(label, input);
  }
  throw Error('unavailable');
}
