// 思考翻译服务 4 语面向用户消息词典（L0 纯 CJS，非 CJK 零汉字）
'use strict';

const { createMessageResolver } = require('./service-locale.cjs');

const TRANSLATOR_MESSAGES = Object.freeze({
  'zh-CN': {
    defaultProfileName: 'OpenAI 兼容主力渠道',
    profileFallbackName: '渠道 {n}',
    missingModel: '请先选择或输入模型 ID（Model）',
    missingApiKey: '请先填写 API Key（本地 Ollama / LM Studio / vLLM 渠道可留空）',
    testPrompt: '请仅用简体中文回复“连通正常”四个字。',
    invalidJson: '响应非合法 JSON',
    emptyReplyLength: '模型达到输出上限，未返回回复正文',
    emptyReply: '模型未返回回复正文',
  },
  en: {
    defaultProfileName: 'OpenAI-Compatible Primary',
    profileFallbackName: 'Profile {n}',
    missingModel: 'Please select or enter a Model ID first',
    missingApiKey: 'Please enter an API Key first (optional for local Ollama / LM Studio / vLLM)',
    testPrompt: 'Reply with only "OK".',
    invalidJson: 'Response is not valid JSON',
    emptyReplyLength: 'Model reached the output token limit without returning reply text',
    emptyReply: 'Model returned no reply content',
  },
  ja: {
    defaultProfileName: 'OpenAI 互換メインチャネル',
    profileFallbackName: 'チャネル {n}',
    missingModel: '先にモデル ID（Model）を選択または入力してください',
    missingApiKey: '先に API Key を入力してください（ローカル Ollama / LM Studio / vLLM は空欄可）',
    testPrompt: '「接続正常」とだけ返信してください。',
    invalidJson: '応答が有効な JSON ではありません',
    emptyReplyLength: '出力トークン上限に達したため、応答本文が返されませんでした',
    emptyReply: 'モデルから応答本文が返されませんでした',
  },
  de: {
    defaultProfileName: 'OpenAI-kompatibler Hauptkanal',
    profileFallbackName: 'Profil {n}',
    missingModel: 'Bitte zuerst eine Modell-ID (Model) auswählen oder eingeben',
    missingApiKey: 'Bitte zuerst einen API-Schlüssel eingeben (optional für lokales Ollama / LM Studio / vLLM)',
    testPrompt: 'Antworte nur mit "OK".',
    invalidJson: 'Die Antwort ist kein gültiges JSON',
    emptyReplyLength: 'Das Modell hat das Ausgabelimit erreicht, ohne Antworttext zurückzugeben',
    emptyReply: 'Das Modell hat keinen Antworttext zurückgegeben',
  },
});

const getTranslatorMessage = createMessageResolver(TRANSLATOR_MESSAGES);

module.exports = {
  TRANSLATOR_MESSAGES,
  getTranslatorMessage,
};
