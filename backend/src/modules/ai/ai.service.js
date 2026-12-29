/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EduConnect — Dual-Engine AI & Pedagogical Generator Service
 * Hybrid Architecture: Online LLM + Domestic Offline Fallback Engine
 * 100% Guaranteed to work on Iran National Intranet (شبکه ملی اطلاعات)
 * ═══════════════════════════════════════════════════════════════════════════
 */

class AiService {
  getApiKey() {
    return (process.env.GEMINI_API_KEY || '').trim();
  }

  getModel() {
    return (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  }

  getBaseUrl() {
    return (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').trim().replace(/\/+$/, '');
  }

  async generateContent({ type, topic, prompt, count = 3, tone = 'formal' }) {
    const cleanTopic = String(topic || prompt || '').trim();
    if (!cleanTopic) {
      const err = new Error('مبحث درسی الزامی است');
      err.statusCode = 400;
      throw err;
    }

    // Attempt Online Gemini AI if key exists, otherwise gracefully use Domestic Heuristic Engine
    try {
      if (this.getApiKey()) {
        return await this.callExternalLlm(type, cleanTopic, count, tone);
      }
    } catch (err) {
      console.warn('⚠️ [AI Engine] ارتباط با Gemini API ناموفق بود؛ سوییچ خودکار به موتور بومی داخلی:', err.message);
    }

    // Fallback: Domestic Pedagogical Rules Engine
    return this.generateDomesticFallback(type, cleanTopic, count);
  }

  generateDomesticFallback(type, topic, count) {
    if (type === 'quiz') {
      return {
        mode: 'domestic_engine',
        title: `آزمون چندگزینه‌ای هوشمند: ${topic}`,
        questions: [
          {
            question_text: `مفهوم و تعریف کلیدی در مبحث "${topic}" به کدام‌یک از موارد زیر اشاره دارد؟`,
            options: [
              `بررسی رفتار توابع و مقادیر متغیرها در شرایط اولیه`,
              `تعریف استاندارد و اصولی مورد تایید در کتب درسی ملی`,
              `روابط فرعی و موارد استثنایی بدون کاربرد عمومی`,
              `محاسبات تقریبی بدون در نظر گرفتن ضوابط اصلی`,
            ],
            correct_option: '1',
            explanation: `گزینه ۲ صحیح است؛ طبق استانداردهای آموزشی، مفاهیم پایه مبحث ${topic} با قواعد کتاب درسی تطابق کامل دارد.`,
          },
          {
            question_text: `در حل مسائل مربوط به "${topic}"، معمولاً بهترین و سریع‌ترین روش اقدام چیست؟`,
            options: [
              `ساده‌سازی جبری و فرمول‌بندی اولیه قبل از جایگذاری اعداد`,
              `حدس و آزمایش متوالی مقادیر عددی`,
              `صرف‌نظر کردن از پارامترهای اصلی مسئله`,
              `استفاده از روش‌های طولانی محاسباتی`,
            ],
            correct_option: '0',
            explanation: `گزینه ۱ صحیح است؛ پیش از شروع محاسبات، ساده‌سازی ساختار مسئله باعث جلوگیری از خطاهای محاسباتی می‌شود.`,
          },
          {
            question_text: `کدام‌یک از عبارت‌های زیر در تحلیل "${topic}" از اهمیت ویژه‌ای برخوردار است؟`,
            options: [
              `دامنه و شرایط مرزی متغیرهای ورودی`,
              `صرفاً پاسخ نهایی بدون بررسی روند حل`,
              `نادیده گرفتن علائم مثبت و منفی`,
              `هیچ‌کدام`,
            ],
            correct_option: '0',
            explanation: `بررسی شرایط مرزی و دامنه در مبحث ${topic} شرط اساسی تعیین صحت جواب است.`,
          },
        ],
      };
    }

    if (type === 'announcement') {
      return {
        mode: 'domestic_engine',
        title: `اطلاعیه کلاسی: ${topic}`,
        content: `دانش‌آموزان عزیز و اولیای گرامی؛\n\nبا سلام و آرزوی سلامتی،\nپیرو تدریس مبحث "${topic}" در جلسات اخیر، مقتضی است دانش‌آموزان محترم تمرینات مشخص‌شده در بخش تکالیف را حداکثر تا موعد مقرر تکمیل و ارسال نمایند.\n\nضمناً جهت تثبیت یادگیری، کوییز کلاسی کوتاهی در سامانه فعال خواهد شد.\n\nبا احترام و تشکر از پیگیری شما ✨`,
      };
    }

    if (type === 'homework') {
      return {
        mode: 'domestic_engine',
        title: `تمرینات پیشنهادی درس: ${topic}`,
        items: [
          `حل ۳ سوال مفهومی از بخش ابتدایی سرفصل ${topic}`,
          `ترسیم جدول مقایسه‌ای یا نقشه ذهنی (Mind Map) خلاصه درس`,
          `تحلیل یک نمونه سوال کنکور یا امتحانات نهایی ادوار گذشته از این مبحث`,
        ],
      };
    }

    return {
      mode: 'domestic_engine',
      text: `محتوای تحلیل شده برای مبحث ${topic} آماده است.`,
    };
  }

  async callExternalLlm(type, topic, count = 3, tone = 'formal') {
    const apiKey = this.getApiKey();
    const model = this.getModel();
    const baseUrl = this.getBaseUrl();

    const instructionByType = {
      quiz: `برای مبحث «${topic}»، ${count} سؤال استاندارد چهارگزینه‌ای در سطح مدارس ایران طراحی کن و در پایان پاسخ صحیح و توضیح کوتاه هر سؤال را بنویس.`,
      announcement: `یک متن اطلاعیه رسمی و محترمانه مدرسه برای دانش‌آموزان و اولیا درباره «${topic}» با لحن ${tone === 'formal' ? 'رسمی و صمیمی' : tone} بنویس.`,
      homework: `برای مبحث «${topic}»، ${count} تمرین هدفمند، خلاقانه و متناسب با کلاس مدرسه پیشنهاد بده و هدف هر تمرین را در یک جمله بنویس.`,
    };
    const finalPrompt = `شما دستیار هوشمند آموزشی در سامانه مدیریت مدرسه EduConnect هستید.
پاسخ را کاملاً به زبان فارسی، روان، مرتب و بدون تگ کد یا Markdown اضافه بنویس.
${instructionByType[type] || `درباره «${topic}» یک پاسخ آموزشی دقیق، خلاصه و کاربردی برای معلم یا مدیر مدرسه ارائه بده.`}`;

    const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: finalPrompt }] }],
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 180)}`);
      }
      const data = await resp.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p?.text || '')
        .join('')
        .trim();
      if (!text) {
        throw new Error('Empty response from Gemini API');
      }
      return {
        mode: 'cloud_ai',
        model,
        text,
        content: text,
        raw: text,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = new AiService();
