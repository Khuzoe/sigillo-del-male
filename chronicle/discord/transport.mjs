import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, EmbedBuilder, Events,
  GatewayIntentBits, MessageFlags, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { entersState, joinVoiceChannel, VoiceConnectionStatus } from '@discordjs/voice';
import OpusScript from 'opusscript';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { rate } from './tracks.mjs';

const noMentions = { parse: [], repliedUser: false };
const idle = 'In attesa';
const labels = {
  ready: idle, recording: '🔴 Registrazione in corso', paused: '⏸️ Registrazione sospesa',
  processing: 'Registrazione terminata · in elaborazione', offline: 'Disconnesso', error: 'Intervento necessario sul PC'
};
const commands = [
  ['avvia', 'Avvia la registrazione vocale'], ['pausa', 'Sospendi la registrazione'],
  ['riprendi', 'Riprendi la registrazione'], ['termina', 'Termina ed elabora la sessione'],
  ['nota', 'Segna il momento nella cronaca'], ['stato', 'Controlla lo stato del registratore'],
  ['pannello', 'Mostra il pannello nel canale configurato']
];
const actions = { avvia: 'start', pausa: 'pause', riprendi: 'resume', termina: 'stop', nota: 'note', stato: 'status', pannello: 'panel' };

export function slashCommand() {
  const command = new SlashCommandBuilder().setName('sessione').setDescription('Khuzoe Chronicle');
  for (const [name, description] of commands) {
    command.addSubcommand(sub => {
      sub.setName(name).setDescription(description);
      if (name === 'nota') sub.addStringOption(field => field.setName('testo').setDescription('Nota per la cronaca')
        .setRequired(true).setMaxLength(1000));
      return sub;
    });
  }
  return command.toJSON();
}

function description(status) {
  const state = labels[status.state] || idle;
  const minutes = Math.floor(status.elapsed / 60);
  const seconds = String(Math.floor(status.elapsed % 60)).padStart(2, '0');
  return [state, status.id && ('Durata ' + minutes + 'm ' + seconds + 's · Tracce ' + status.tracks.length),
    status.warning && 'Attenzione · verifica il registratore sul PC'].filter(Boolean).join('\n');
}

export function panelPayload(config, status, prefix) {
  const active = ['recording', 'paused'].includes(status.state);
  const enabled = status.connected && status.state !== 'processing';
  const notice = 'Le voci dei partecipanti autorizzati vengono registrate sul PC per preparare la cronaca. ' +
    'Il testo può essere elaborato da Astra. Avvia solo con il consenso di tutti.';
  const embed = new EmbedBuilder().setTitle('Khuzoe Chronicle')
    .setDescription('<#' + config.voiceId + '> · ' + config.campaignId + '\n\n' + description(status))
    .setColor(status.state === 'recording' ? 0xb64050 : 0x64508c)
    .setFooter({ text: notice });
  const row = new ActionRowBuilder();
  function button(id, label, style, available) {
    row.addComponents(new ButtonBuilder().setCustomId(prefix + id).setLabel(label).setStyle(style)
      .setDisabled(!enabled || !available));
  }
  button('start', 'Avvia', ButtonStyle.Success, !active);
  if (status.state === 'paused') button('resume', 'Riprendi', ButtonStyle.Primary, true);
  else button('pause', 'Pausa', ButtonStyle.Secondary, active);
  button('note', 'Aggiungi nota', ButtonStyle.Secondary, active);
  button('stop', 'Termina ed elabora', ButtonStyle.Danger, active);
  return { allowedMentions: noMentions, embeds: [embed], components: [row] };
}

export function permitted(config, interaction) {
  return interaction.guildId === config.guildId &&
    [config.textId, config.voiceId].includes(interaction.channelId) &&
    config.operators.includes(interaction.user.id);
}

// Each stream corresponds to one Discord account, not to an inferred speaker.
// The receiver handles transport and DAVE before delivering Opus frames.
export function captureVoice(receiver, members, sink, accept) {
  const streams = new Map();
  let closed = false;
  function listen(member) {
    const id = member.discordId;
    if (closed || streams.has(id)) return;
    const stream = receiver.subscribe(id);
    streams.set(id, stream);
    let decoder;
    stream.on('data', packet => {
      if (closed || !accept(id)) return;
      let pcm;
      try {
        decoder ??= new OpusScript(rate, 1, OpusScript.Application.VOIP);
        pcm = decoder.decode(packet);
      } catch {
        sink.warn('Audio Opus incompleto per ' + member.name + '. Verifica la traccia.');
        return;
      }
      sink.audio(member, pcm);
    });
    stream.on('error', () => {
      if (!closed) sink.warn('Interruzione audio per ' + member.name + '. Controlla la registrazione.');
    });
    stream.once('close', () => {
      decoder?.delete();
      streams.delete(id);
      if (!closed) setTimeout(() => listen(member), 350).unref();
    });
  }
  members.forEach(listen);
  return () => {
    closed = true;
    for (const stream of streams.values()) stream.destroy();
  };
}

export async function connectDiscord(config, token, controls, sink) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  const prefix = 'khz:' + randomUUID() + ':';
  let guild, channel, voice, panel, announcement, connection, closeStreams, closing = false;
  let updates = Promise.resolve();
  const refresh = (create = false) => {
    const task = updates.then(async () => {
      if (closing) return;
      const state = controls.status();
      const view = panelPayload(config, state, prefix);
      if (panel) {
        try { await panel.edit(view); }
        catch (error) {
          if (error.code !== 10008) throw error;
          panel = undefined;
        }
      }
      if (create && !panel) panel = await channel.send(view);
    });
    updates = task.catch(() => {});
    return task;
  };
  const channelOf = id => guild.voiceStates.cache.get(id)?.channelId;
  const privateReply = content => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: noMentions });

  async function handle(interaction) {
    let action;
    if (interaction.isChatInputCommand() && interaction.commandName === 'sessione') {
      action = actions[interaction.options.getSubcommand()];
    } else if (interaction.isButton() || interaction.isModalSubmit()) {
      if (!interaction.customId.startsWith('khz:')) return;
      if (!interaction.customId.startsWith(prefix)) return interaction.reply(privateReply('Pannello scaduto. Usa /sessione pannello.'));
      action = interaction.customId.slice(prefix.length);
    }
    if (!Object.values(actions).includes(action)) return;
    if (!permitted(config, interaction)) return interaction.reply(privateReply('Comando riservato agli operatori nei canali configurati.'));
    if (['start', 'resume'].includes(action) && channelOf(interaction.user.id) !== config.voiceId) {
      return interaction.reply(privateReply('Entra nel canale vocale configurato prima di registrare.'));
    }
    if (interaction.isButton() && action === 'note') {
      const field = new TextInputBuilder().setCustomId('text').setLabel('Testo della nota')
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000);
      return interaction.showModal(new ModalBuilder().setTitle('Aggiungi una nota')
        .setCustomId(prefix + 'note').addComponents(new ActionRowBuilder().addComponents(field)));
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const text = action !== 'note' ? undefined : interaction.isModalSubmit()
        ? interaction.fields.getTextInputValue('text') : interaction.options.getString('testo', true);
      await controls[action](text);
      await interaction.editReply({ content: action === 'note' ? 'Nota aggiunta.' : description(controls.status()),
        allowedMentions: noMentions });
    } catch {
      await interaction.editReply({ content: 'Operazione non riuscita. Controlla lo stato sul PC.', allowedMentions: noMentions });
    }
  }

  client.on(Events.Error, () => sink.warn('Connessione Discord instabile.'));
  client.on(Events.ShardError, () => sink.warn('Connessione Discord interrotta. Verifica il registratore.'));
  client.on(Events.InteractionCreate, i => {
    if (!closing && guild && channel) handle(i).catch(() => sink.warn('Risposta Discord non consegnata.'));
  });
  client.on(Events.VoiceStateUpdate, (before, after) => {
    if (!connection || after.guild.id !== config.guildId) return;
    if (after.id === client.user.id && before.channelId === config.voiceId && after.channelId !== config.voiceId) {
      sink.interrupted();
    }
    if (after.channelId === config.voiceId && before.channelId !== after.channelId &&
      !after.member?.user.bot && !config.members.some(member => member.discordId === after.id)) {
      sink.warn('Un partecipante fuori elenco non viene registrato.');
    }
  });

  try {
    await client.login(token);
    if (!client.isReady()) await once(client, Events.ClientReady, { signal: AbortSignal.timeout(25000) });
    guild = client.guilds.cache.get(config.guildId);
    voice = guild?.channels.cache.get(config.voiceId);
    channel = guild?.channels.cache.get(config.textId);
    if (voice?.type !== ChannelType.GuildVoice || !channel?.isSendable()) {
      throw new Error('Canali Discord non disponibili.');
    }
    // Upsert this application's single command, preserving unrelated commands.
    await guild.commands.create(slashCommand());
  } catch {
    closing = true;
    await client.destroy().catch(() => {});
    throw new Error('Verifica token del bot, server, canali Discord e permessi per i comandi.');
  }

  const setRecordStatus = text => {
    if (client.isReady()) client.user.setActivity(text);
  };
  async function leave() {
    const current = connection;
    connection = undefined;
    closeStreams?.();
    closeStreams = undefined;
    if (current && current.state.status !== VoiceConnectionStatus.Destroyed) current.destroy();
    if (client.isReady()) client.user.setActivity();
    if (announcement) {
      const active = announcement;
      announcement = undefined;
      await active.edit({ content: '⏹️ Registrazione di Khuzoe Chronicle terminata.', allowedMentions: noMentions })
        .catch(() => sink.warn('Impossibile aggiornare il messaggio nel vocale.'));
    }
  }

  return {
    ready: () => client.isReady() && !closing,
    present: () => config.members.filter(member => channelOf(member.discordId) === config.voiceId)
      .map(member => member.discordId),
    refresh,
    async join() {
      if (!config.members.some(m => channelOf(m.discordId) === config.voiceId)) {
        throw new Error('Nessun partecipante autorizzato nel canale vocale.');
      }
      await refresh(true);
      announcement = await voice.send({
        content: '🔴 Khuzoe Chronicle registra le voci dei partecipanti autorizzati sul PC. Il testo può essere elaborato da Astra. Per sospendere, avvisa l’operatore.',
        allowedMentions: noMentions
      });
      setRecordStatus('🔴 Registrazione in corso');
      const current = connection = joinVoiceChannel({
        guildId: config.guildId, channelId: config.voiceId, adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: false, selfMute: true, daveEncryption: true
      });
      current.on('error', () => sink.warn('Errore di connessione vocale. Verifica la registrazione.'));
      current.on(VoiceConnectionStatus.Disconnected, () => {
        if (connection !== current) return;
        sink.warn('Breve disconnessione dal canale vocale. Verifica la continuità dell’audio.');
        entersState(current, VoiceConnectionStatus.Ready, 15000).catch(() => {
          if (connection === current) sink.interrupted();
        });
      });
      await entersState(current, VoiceConnectionStatus.Ready, 25000);
      closeStreams = captureVoice(current.receiver, config.members, sink, id =>
        connection === current && current.state.status === VoiceConnectionStatus.Ready &&
        current.joinConfig.channelId === config.voiceId && channelOf(id) === config.voiceId &&
        channelOf(client.user.id) === config.voiceId && !guild.members.cache.get(id)?.user.bot && sink.recording());
    },
    async changePause(paused) {
      const caption = paused ? '⏸️ Registrazione sospesa' : '🔴 Registrazione in corso';
      setRecordStatus(caption);
      await announcement.edit({ content: caption + ' · Khuzoe Chronicle. Voci autorizzate salvate sul PC. ' +
        'Il testo può essere elaborato da Astra. Per sospendere, avvisa l’operatore.', allowedMentions: noMentions });
    },
    async notify(text) {
      if (config.notify) await channel.send({ content: String(text).slice(0, 1800), allowedMentions: noMentions });
    },
    leave,
    async destroy() {
      closing = true;
      await leave();
      await updates;
      if (panel) await panel.edit({ content: 'Khuzoe Chronicle disconnesso. Usa /sessione pannello alla prossima connessione.',
        components: [], embeds: [], allowedMentions: noMentions }).catch(() => {});
      await client.destroy();
    }
  };
}
