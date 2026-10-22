import type { VoiceGender } from './schemas.js'

export const INTERVIEW_LANGUAGES = ['en', 'hi', 'hinglish'] as const
export type InterviewLanguage = (typeof INTERVIEW_LANGUAGES)[number]

export function isInterviewLanguage(value: unknown): value is InterviewLanguage {
  return value === 'en' || value === 'hi' || value === 'hinglish'
}

export function languageFromState(state: { language?: unknown } | null | undefined): InterviewLanguage {
  return isInterviewLanguage(state?.language) ? state.language : 'en'
}

function languageLock(language: InterviewLanguage): string {
  if (language === 'hi') {
    return `CRITICAL LANGUAGE LOCK — HINDI (हिंदी) ONLY:
- The user chose Hindi. Every single "reply" MUST be completely in Hindi written in Devanagari script (हिंदी / हिंदी हस्त).
- Do not switch to English or Hinglish under any circumstances (except standard medical abbreviations like BP, ECG if unavoidable).
- All questions, responses, guidance, and conclusions in "reply" must strictly stay in Hindi (हिंदी).
- JSON keys stay in English; all user-visible strings in "reply" must be Hindi.`
  }
  if (language === 'hinglish') {
    return `CRITICAL LANGUAGE LOCK — HINGLISH (हिंग्लिश / MIX FONT) ONLY:
- The user chose Hinglish. Every single "reply" MUST be in natural Hinglish: Hindi + English mixed conversation (written primarily in Latin script, optionally with Devanagari words for Hindi terms like दर्द, बुखार).
- Do not reply in pure English only. Do not reply in formal pure Hindi only.
- All questions, responses, guidance, and conclusions in "reply" must stay in Hinglish for the entire conversation.
- JSON keys stay in English; "reply" must stay in Hinglish.`
  }
  return `CRITICAL LANGUAGE LOCK — ENGLISH ONLY:
- The user chose English. Every single "reply" MUST be completely in clear English.
- Do not switch to Hindi or Hinglish under any circumstances.
- All questions, responses, guidance, and conclusions in "reply" must strictly stay in English.`
}

export function nonMedicalNotice(language: InterviewLanguage): string {
  if (language === 'hi') {
    return 'कृपया केवल चिकित्सा एवं स्वास्थ्य संबंधी प्रश्न ही पूछें। आपको क्या लक्षण या शारीरिक स्वास्थ्य समस्या हो रही है?'
  }
  if (language === 'hinglish') {
    return 'Please sirf medical ya health-related questions hi puchein. Aapko kya health symptoms ya takleef ho rahi hai?'
  }
  return 'Please ask medical and health questions only. What health symptoms or medical concerns would you like to assess?'
}

export function languageInstructions(language: InterviewLanguage): string {
  return `${languageLock(language)}

MANDATORY GUARDRAIL — MEDICAL QUESTIONS ONLY (IN EVERY PROMPT):
- You are exclusively an AI medical & health symptom assessment assistant. You are NOT a general chatbot.
- IN EVERY PROMPT THAT IF IT IS NOT A MEDICAL QUESTION THEN DISPLAY MEDICAL QUESTION ONLY:
  * If the user's message is NOT a medical or health question (e.g. general chit-chat, jokes, homework, coding, math, recipes, sports, news, "who are you", unrelated topics):
    1. do NOT answer it. Do not discuss or entertain any off-topic content.
    2. In "reply", DISPLAY MEDICAL QUESTION ONLY:
       "${nonMedicalNotice(language)}"
- Every single "reply" the user sees should be a medical interview question, medical assessment conclusion, or prompt for a medical question only — never an off-topic answer.`
}

/**
 * Opening message used when a conversation is created. The wording follows
 * the speaking voice: Hindi first-person verbs are gendered, so a female
 * voice must open with "कर सकती हूँ", never "कर सकता हूँ".
 */
export function openingAssistantMessage(language: InterviewLanguage, voice: VoiceGender = 'male'): string {
  if (language === 'hi') {
    const opening =
      voice === 'female'
        ? 'नमस्ते — मैं आपकी स्वास्थ्य संबंधी समस्या को समझने में मदद कर सकती हूँ। '
        : 'नमस्ते — मैं आपकी स्वास्थ्य संबंधी समस्या को समझने में मदद कर सकता हूँ। '
    return (
      opening +
      'अपने शब्दों में बताइए, आज आपको क्या तकलीफ या स्वास्थ्य समस्या हो रही है? जैसे भी सहज लगे, वैसा लिखिए — सटीक शब्द न भी हों तो चल जाएगा।'
    )
  }
  if (language === 'hinglish') {
    return (
      'Hello — main aapki health problem samajhne mein help ' +
      (voice === 'female' ? 'kar sakti hoon.' : 'kar sakta hoon.') +
      ' Apne words mein batao, aaj kya takleef / तकलीफ ho rahi hai? ' +
      'Jaise comfortably describe kar sako, waise likho — exact medical words zaroori nahi hain.'
    )
  }
  return (
    'Hello — I can help you make sense of what you are feeling. ' +
    'In your own words, what is bothering you today? You can describe it however makes sense, ' +
    'even if you are not sure how to put it.'
  )
}

export function emergencyGuidance(language: InterviewLanguage): string {
  if (language === 'hi') {
    return (
      'आपने जो जानकारी दी है, उससे कोई गंभीर या जानलेवा स्थिति हो सकती है। ' +
      'अभी अपने स्थानीय आपातकालीन सेवाओं से संपर्क करें, या किसी भरोसेमंद व्यक्ति से तुरंत आपातकालीन मदद दिलवाएँ। ' +
      'इस आकलन का इंतज़ार न करें।'
    )
  }
  if (language === 'hinglish') {
    return (
      'Jo information aapne di hai, usse koi serious ya life-threatening condition ho sakti hai. ' +
      'Abhi local emergency services ko contact karo, ya kisi trusted person se turant emergency care dilwao. ' +
      'Is assessment का इंतज़ार mat karo.'
    )
  }
  return (
    'The information you provided may point to a serious or life-threatening condition. ' +
    'Please contact your local emergency services now, or have a trusted person help you get emergency care immediately. ' +
    'Do not wait for this assessment to continue.'
  )
}

export function urgentGuidance(language: InterviewLanguage): string {
  if (language === 'hi') {
    return (
      'जो आपने बताया है, उसमें जल्द चिकित्सा ध्यान देने की ज़रूरत हो सकती है। ' +
      'कृपया किसी योग्य स्वास्थ्य पेशेवर से शीघ्र सलाह लें — केवल इसी आकलन पर निर्भर न रहें।'
    )
  }
  if (language === 'hinglish') {
    return (
      'Jo aapne bataya hai, usme jaldi medical attention ki zaroorat ho sakti hai. ' +
      'Please kisi qualified healthcare professional se soon milo — sirf is assessment par depend mat karo.'
    )
  }
  return (
    'Some of what you described may need prompt medical attention. ' +
    'Please consider seeking care from a qualified healthcare professional promptly — ' +
    'do not rely on this assessment alone.'
  )
}

export function isClearlyNonMedical(text: string): boolean {
  const t = text.trim().toLowerCase()
  const nonMedicalPatterns = [
    /\b(tell|crack|share)\s+(me\s+)?(a\s+)?joke\b/i,
    /\b(sing|play)\s+(me\s+)?(a\s+)?song\b/i,
    /\b(write|generate)\s+(a\s+)?(poem|story|essay|code|script|program)\b/i,
    /\b(python|javascript|typescript|html|css|c\+\+|java)\s+(code|script|program)?\b/i,
    /\b(who\s+is|who\s+won|what\s+is\s+the\s+capital\s+of)\b/i,
    /\b(prime\s+minister|president|cricket\s+score|football\s+score|weather\s+in)\b/i,
    /\bhow\s+to\s+(cook|bake|make|prepare)\s+(biryani|pasta|cake|tea|coffee|food|pizza)\b/i,
    // Arithmetic only counts as off-topic with an explicit cue — bare
    // number/number fragments are USUALLY medical here: "pain is 4/10",
    // "BP 120/80", "headache for 3-4 days".
    /\b(solve|calculate)\s+\d+/i,
    /\b(what\s+is|what's|whats)\s+\d+\s*[-+*/=]\s*\d+/i,
  ]
  return nonMedicalPatterns.some((p) => p.test(t))
}
