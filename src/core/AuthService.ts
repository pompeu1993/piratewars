import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import {
  canBuyGaragePart,
  canResearchTechNode,
  getDefaultFactionXpMap,
  getDefaultUnlockedTechsMap,
  getHighestOwnedHullSize,
  isFactionId,
  sanitizeFactionXpMap,
  sanitizeUnlockedTechsMap,
  type FactionId,
  type PartId,
} from '../config/factions';
import {
  createStarterLoadout,
  sanitizeShipLoadout,
  type ShipLoadout,
} from '../config/shipLoadout';
import { DEFAULT_PLAYER_FLAG, sanitizeShipFlag, type ShipFlag } from './FlagGenerator';
import { DEFAULT_SHIP_STYLE, sanitizeShipStyle, type ShipStyle } from './ShipStyle';
import { isSupabaseConfigured, supabase } from './SupabaseClient';

export interface CaptainProfile {
  id: string;
  captain_name: string;
  flag_config: ShipFlag;
  ship_config: ShipStyle;
  faction_id: FactionId;
  faction_selected: boolean;
  gold_bank: number;
  faction_xp: Record<FactionId, number>;
  /** Techs researched / unlocked in the Diablo Tech Tree (available to buy in the Garage!) */
  unlocked_techs: Record<FactionId, PartId[]>;
  /** Accessories purchased with Gold in the Need for Speed Garage (free to equip/swap anytime!) */
  owned_parts: Record<FactionId, PartId[]>;
  /** Active FreeSample P/M/G hull + modular attachments per faction */
  ship_blueprints: Partial<Record<FactionId, ShipLoadout>>;
  best_level: number;
  best_supplies: number;
  best_gold: number;
  total_kills: number;
  matches_played: number;
}

export interface AuthActionResult {
  ok: boolean;
  profile?: CaptainProfile;
  needsEmailConfirmation?: boolean;
  message?: string;
}

interface ProfileRow {
  id: string;
  captain_name: string;
  flag_config: unknown;
  ship_config?: unknown;
  faction_id?: unknown;
  faction_selected?: unknown;
  gold_bank?: unknown;
  faction_xp?: unknown;
  unlocked_techs?: unknown;
  owned_parts?: unknown;
  ship_blueprints?: unknown;
  best_level: number;
  best_supplies: number;
  best_gold: number;
  total_kills: number;
  matches_played: number;
}

const PROFILE_SELECT_COLS =
  'id, captain_name, flag_config, ship_config, faction_id, faction_selected, gold_bank, faction_xp, unlocked_techs, owned_parts, ship_blueprints, best_level, best_supplies, best_gold, total_kills, matches_played';

function sanitizeLoadoutsMap(
  raw: unknown,
  owned: Record<FactionId, PartId[]>
): Partial<Record<FactionId, ShipLoadout>> {
  const out: Partial<Record<FactionId, ShipLoadout>> = {};
  if (!raw || typeof raw !== 'object') return out;
  const o = raw as Record<string, unknown>;
  for (const id of ['corsairs', 'imperial', 'cursed'] as FactionId[]) {
    if (o[id]) {
      out[id] = sanitizeShipLoadout(o[id], id, owned[id]);
    }
  }
  return out;
}

export function getActiveLoadoutForProfile(profile: CaptainProfile, faction = profile.faction_id): ShipLoadout {
  const owned = profile.owned_parts[faction];
  const saved = profile.ship_blueprints[faction];
  if (saved) {
    return sanitizeShipLoadout(saved, faction, owned);
  }
  return createStarterLoadout(faction, getHighestOwnedHullSize(owned));
}

function mapRow(row: ProfileRow): CaptainProfile {
  const faction_id: FactionId = isFactionId(row.faction_id) ? row.faction_id : 'corsairs';
  const faction_xp = sanitizeFactionXpMap(row.faction_xp);
  const unlocked_techs = sanitizeUnlockedTechsMap(row.unlocked_techs);
  const owned_parts = sanitizeUnlockedTechsMap(row.owned_parts);
  const ship_blueprints = sanitizeLoadoutsMap(row.ship_blueprints, owned_parts);
  const goldRaw = Number(row.gold_bank);

  return {
    id: row.id,
    captain_name: row.captain_name,
    flag_config: sanitizeShipFlag(row.flag_config),
    ship_config: sanitizeShipStyle(row.ship_config),
    faction_id,
    faction_selected: Boolean(row.faction_selected),
    gold_bank: Number.isFinite(goldRaw) && goldRaw >= 0 ? Math.floor(goldRaw) : 0,
    faction_xp,
    unlocked_techs,
    owned_parts,
    ship_blueprints,
    best_level: Math.max(1, Number(row.best_level) || 1),
    best_supplies: Math.max(0, Number(row.best_supplies) || 0),
    best_gold: Math.max(0, Number(row.best_gold) || 0),
    total_kills: Math.max(0, Number(row.total_kills) || 0),
    matches_played: Math.max(0, Number(row.matches_played) || 0),
  };
}

function fallbackCaptainName(user: User): string {
  const metaName =
    typeof user.user_metadata?.captain_name === 'string'
      ? user.user_metadata.captain_name.trim()
      : '';
  if (metaName.length >= 2) return metaName.slice(0, 24);
  const emailPrefix = (user.email ?? '').split('@')[0]?.replace(/[^a-zA-Z0-9 _-]/g, '').trim() ?? '';
  if (emailPrefix.length >= 2) return emailPrefix.slice(0, 20);
  return `Cap. ${user.id.slice(0, 4).toUpperCase()}`;
}

export function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) {
    return 'E-mail ou senha incorretos. Verifique seus dados e tente novamente.';
  }
  if (m.includes('email not confirmed')) {
    return 'Confirme seu e-mail pelo link enviado antes de entrar nos sete mares.';
  }
  if (m.includes('user already registered') || m.includes('already been registered')) {
    return 'Este e-mail já possui uma conta. Use a aba Entrar para acessar.';
  }
  if (m.includes('password should be at least')) {
    return 'A senha precisa ter pelo menos 6 caracteres.';
  }
  if (m.includes('unable to validate email') || m.includes('invalid email')) {
    return 'Informe um endereço de e-mail válido.';
  }
  if (m.includes('rate limit') || m.includes('too many requests') || m.includes('over_email_send_rate_limit')) {
    return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
  }
  if (m.includes('network') || m.includes('fetch')) {
    return 'Não foi possível conectar ao servidor. Verifique sua internet.';
  }
  return message || 'Não foi possível completar a autenticação.';
}

export class AuthService {
  private lastSavedKey = '';
  private syncChain: Promise<void> = Promise.resolve();

  get isConfigured(): boolean {
    return isSupabaseConfigured && supabase !== null;
  }

  /** Validates persisted session against Supabase Auth and loads the captain's profile */
  async restoreSession(): Promise<CaptainProfile | null> {
    if (!supabase) return null;
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !sessionData.session) return null;

    // Validate JWT/user server-side so revoked/deleted accounts never remain stuck logged in
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      await supabase.auth.signOut().catch(() => {});
      return null;
    }

    return this.fetchOrCreateProfile(userData.user);
  }

  async signIn(email: string, password: string): Promise<AuthActionResult> {
    if (!supabase) {
      return { ok: false, message: 'Supabase não configurado neste ambiente.' };
    }

    const cleanEmail = email.trim().toLowerCase();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error || !data.user) {
      return { ok: false, message: translateAuthError(error?.message ?? '') };
    }

    const profile = await this.fetchOrCreateProfile(data.user);
    return { ok: true, profile };
  }

  async signUp(
    email: string,
    password: string,
    captainName?: string,
    flagConfig?: ShipFlag,
    shipConfig?: ShipStyle
  ): Promise<AuthActionResult> {
    if (!supabase) {
      return { ok: false, message: 'Supabase não configurado neste ambiente.' };
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailFallback = cleanEmail.split('@')[0]?.replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'Capitão';
    const rawName = (captainName ?? '').trim();
    const cleanName = (rawName.length >= 2 ? rawName : emailFallback.length >= 2 ? emailFallback : 'Capitão').slice(0, 24);
    if (password.length < 6) {
      return { ok: false, message: 'A senha precisa ter pelo menos 6 caracteres.' };
    }

    const safeFlag = sanitizeShipFlag(flagConfig ?? DEFAULT_PLAYER_FLAG);
    const safeShip = sanitizeShipStyle(shipConfig ?? DEFAULT_SHIP_STYLE);
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: {
          captain_name: cleanName,
          flag_config: safeFlag,
          ship_config: safeShip,
        },
      },
    });

    if (error) {
      return { ok: false, message: translateAuthError(error.message) };
    }

    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        ok: false,
        message: 'Este e-mail já está cadastrado. Use a aba Entrar para acessar sua conta.',
      };
    }

    if (data.session && data.user) {
      const profile = await this.fetchOrCreateProfile(data.user, cleanName, safeFlag, safeShip);
      return { ok: true, profile };
    }

    return {
      ok: true,
      needsEmailConfirmation: true,
      message:
        'Conta criada! Enviamos um link de confirmação para o seu e-mail. Confirme para entrar no estaleiro.',
    };
  }

  /** Persists updated captain nick, pirate flag, 3D ship style, selected faction & modular FreeSample loadout */
  async saveCustomization(
    profile: CaptainProfile,
    captainName: string,
    flagConfig: ShipFlag,
    shipConfig: ShipStyle,
    factionId?: FactionId,
    loadout?: ShipLoadout
  ): Promise<{ ok: boolean; profile: CaptainProfile; message?: string }> {
    const cleanName = captainName.trim().slice(0, 24);
    if (cleanName.length < 2) {
      return {
        ok: false,
        profile,
        message: 'O nick do capitão precisa ter entre 2 e 24 caracteres.',
      };
    }

    const nextFaction: FactionId = factionId ?? profile.faction_id;
    const safeFlag = sanitizeShipFlag(flagConfig);
    const safeShip = sanitizeShipStyle(shipConfig);
    const nextBlueprints: Partial<Record<FactionId, ShipLoadout>> = { ...profile.ship_blueprints };
    if (loadout) {
      nextBlueprints[nextFaction] = sanitizeShipLoadout(
        loadout,
        nextFaction,
        profile.owned_parts[nextFaction]
      );
    }

    const updated: CaptainProfile = {
      ...profile,
      captain_name: cleanName,
      flag_config: safeFlag,
      ship_config: safeShip,
      faction_id: nextFaction,
      faction_selected: true,
      ship_blueprints: nextBlueprints,
    };

    if (!supabase) {
      return { ok: true, profile: updated };
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        captain_name: cleanName,
        flag_config: safeFlag,
        ship_config: safeShip,
        faction_id: nextFaction,
        faction_selected: true,
        ship_blueprints: nextBlueprints,
      })
      .eq('id', profile.id);

    if (error) {
      return {
        ok: false,
        profile,
        message: 'Não foi possível salvar seu navio agora. Tente novamente.',
      };
    }

    return { ok: true, profile: updated };
  }

  /** Step 1 (Diablo Tech Tree): Researches/unlocks an accessory using Faction XP so it becomes available to buy! */
  async researchFactionTech(
    profile: CaptainProfile,
    faction: FactionId,
    partId: PartId
  ): Promise<{ ok: boolean; profile: CaptainProfile; message?: string }> {
    const unlocked = profile.unlocked_techs[faction] ?? [];
    const factionXp = profile.faction_xp[faction] ?? 0;
    const check = canResearchTechNode(faction, partId, unlocked, factionXp);
    if (!check.ok || !check.node) {
      return { ok: false, profile, message: check.reason ?? 'Não disponível para liberar.' };
    }

    const nextUnlockedMap: Record<FactionId, PartId[]> = {
      ...profile.unlocked_techs,
      [faction]: [...unlocked, partId],
    };

    const updated: CaptainProfile = {
      ...profile,
      unlocked_techs: nextUnlockedMap,
    };

    if (!supabase) {
      return { ok: true, profile: updated };
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        unlocked_techs: nextUnlockedMap,
      })
      .eq('id', profile.id);

    if (error) {
      return { ok: false, profile, message: 'Falha ao liberar tecnologia no servidor.' };
    }

    return { ok: true, profile: updated };
  }

  /** Step 2 (Need for Speed Garage): Purchases an unlocked accessory with Gold so it can be mounted on any hull! */
  async buyGaragePart(
    profile: CaptainProfile,
    faction: FactionId,
    partId: PartId
  ): Promise<{ ok: boolean; profile: CaptainProfile; message?: string }> {
    const unlocked = profile.unlocked_techs[faction] ?? [];
    const owned = profile.owned_parts[faction] ?? [];
    const check = canBuyGaragePart(faction, partId, unlocked, owned, profile.gold_bank);
    if (!check.ok) {
      return { ok: false, profile, message: check.reason ?? 'Não foi possível comprar esta peça.' };
    }

    const nextGold = Math.max(0, profile.gold_bank - check.price);
    const nextOwnedMap: Record<FactionId, PartId[]> = {
      ...profile.owned_parts,
      [faction]: [...owned, partId],
    };

    const updated: CaptainProfile = {
      ...profile,
      gold_bank: nextGold,
      owned_parts: nextOwnedMap,
    };

    if (!supabase) {
      return { ok: true, profile: updated };
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        gold_bank: nextGold,
        owned_parts: nextOwnedMap,
      })
      .eq('id', profile.id);

    if (error) {
      return { ok: false, profile, message: 'Falha ao salvar compra no servidor.' };
    }

    return { ok: true, profile: updated };
  }

  async signOut(): Promise<void> {
    this.lastSavedKey = '';
    if (!supabase) return;
    await supabase.auth.signOut();
  }

  onAuthStateChange(
    cb: (event: AuthChangeEvent, session: Session | null) => void
  ): () => void {
    if (!supabase) return () => {};
    const { data } = supabase.auth.onAuthStateChange(cb);
    return () => data.subscription.unsubscribe();
  }

  async fetchOrCreateProfile(
    user: User,
    preferredName?: string,
    preferredFlag?: ShipFlag,
    preferredShip?: ShipStyle
  ): Promise<CaptainProfile> {
    const defaultProfile: CaptainProfile = {
      id: user.id,
      captain_name: preferredName ?? fallbackCaptainName(user),
      flag_config: preferredFlag ?? sanitizeShipFlag(user.user_metadata?.flag_config ?? DEFAULT_PLAYER_FLAG),
      ship_config: preferredShip ?? sanitizeShipStyle(user.user_metadata?.ship_config ?? DEFAULT_SHIP_STYLE),
      faction_id: 'corsairs',
      faction_selected: false,
      gold_bank: 0,
      faction_xp: getDefaultFactionXpMap(),
      unlocked_techs: getDefaultUnlockedTechsMap(),
      owned_parts: getDefaultUnlockedTechsMap(),
      ship_blueprints: {},
      best_level: 1,
      best_supplies: 0,
      best_gold: 0,
      total_kills: 0,
      matches_played: 0,
    };

    if (!supabase) return defaultProfile;

    const { data, error } = await supabase
      .from('profiles')
      .select(PROFILE_SELECT_COLS)
      .eq('id', user.id)
      .maybeSingle();

    if (!error && data) {
      return mapRow(data as ProfileRow);
    }

    const { data: inserted, error: insertErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: user.id,
          captain_name: defaultProfile.captain_name,
          flag_config: defaultProfile.flag_config,
          ship_config: defaultProfile.ship_config,
          gold_bank: 0,
          faction_xp: defaultProfile.faction_xp,
          owned_parts: defaultProfile.owned_parts,
        },
        { onConflict: 'id' }
      )
      .select(PROFILE_SELECT_COLS)
      .single();

    if (!insertErr && inserted) {
      return mapRow(inserted as ProfileRow);
    }

    return defaultProfile;
  }

  /** Persists earned Gold, Faction Research XP, kills and best records to Supabase! */
  async syncRunStats(
    profile: CaptainProfile,
    run: {
      level: number;
      supplies: number;
      gold: number;
      killsDelta: number;
      goldDelta?: number;
      xpDelta?: number;
      faction?: FactionId;
      matchCompleted?: boolean;
    }
  ): Promise<CaptainProfile> {
    const activeFaction = run.faction ?? profile.faction_id;
    const goldGain = Math.max(0, Math.floor(run.goldDelta ?? 0));
    const xpGain = Math.max(0, Math.floor(run.xpDelta ?? 0));

    const nextGoldBank = profile.gold_bank + goldGain;
    const nextFactionXp: Record<FactionId, number> = {
      ...profile.faction_xp,
      [activeFaction]: (profile.faction_xp[activeFaction] ?? 0) + xpGain,
    };
    const nextBestLevel = Math.max(profile.best_level, run.level);
    const nextBestSupplies = Math.max(profile.best_supplies, run.supplies);
    const nextBestGold = Math.max(profile.best_gold, run.gold, nextGoldBank);
    const nextKills = profile.total_kills + Math.max(0, run.killsDelta);
    const nextMatches = profile.matches_played + (run.matchCompleted ? 1 : 0);

    const updated: CaptainProfile = {
      ...profile,
      gold_bank: nextGoldBank,
      faction_xp: nextFactionXp,
      best_level: nextBestLevel,
      best_supplies: nextBestSupplies,
      best_gold: nextBestGold,
      total_kills: nextKills,
      matches_played: nextMatches,
    };

    const saveKey = `${updated.gold_bank}:${updated.faction_xp[activeFaction]}:${updated.best_level}:${updated.total_kills}:${updated.matches_played}`;
    if (!supabase || saveKey === this.lastSavedKey) {
      return updated;
    }

    const dbClient = supabase;
    const runWrite = async () => {
      try {
        const { error } = await dbClient
          .from('profiles')
          .update({
            gold_bank: updated.gold_bank,
            faction_xp: updated.faction_xp,
            best_level: updated.best_level,
            best_supplies: updated.best_supplies,
            best_gold: updated.best_gold,
            total_kills: updated.total_kills,
            matches_played: updated.matches_played,
          })
          .eq('id', profile.id);

        if (!error) {
          this.lastSavedKey = saveKey;
        }
      } catch {
        // Ignore transient offline sync failures
      }
    };

    this.syncChain = this.syncChain.then(runWrite, runWrite);
    await this.syncChain;

    return updated;
  }
}
