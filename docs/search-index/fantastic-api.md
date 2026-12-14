# Fantastic Jobs API: المرجع بتاعنا

اتقرا من الدوكيومنتيشن اللايف يوم **13 ديسمبر 2026**. أسماء البارامترز والأنواع والقيم منقولة من الـ OpenAPI spec بتاعهم (`https://data.fantastic.jobs/openapi`) زي ما هي. ده الملف اللي نفتحه بدل الدوكيومنتيشن بتاعتهم.

## المحتويات

1. [الـ APIs اللي هنستخدمها](#1-الـ-apis-اللي-هنستخدمها)
2. [الأساسيات: العنوان، المفتاح، الحدود](#2-الأساسيات)
3. [كل الـ endpoints في جدول واحد](#3-كل-الـ-endpoints)
4. الـ endpoints اللي هنستخدمها
   - [4.1 `GET /v1/active-ats`](#41-get-v1active-ats) (الوظايف الجديدة)
   - [4.2 `GET /v1/expired-ats`](#42-get-v1expired-ats) (اللي اتقفل)
   - [4.3 `GET /v1/modified-ats`](#43-get-v1modified-ats) (اللي اتعدل)
   - [4.4 `GET /v1/active-ats-count`](#44-get-v1active-ats-count) (العدّ)
5. اختياري، مستني قرار (LinkedIn)
   - [5.1 `GET /v1/active-jb`](#51-get-v1active-jb)
   - [5.2 `GET /v1/expired-jb`](#52-get-v1expired-jb)
   - [5.3 `GET /v1/active-jb-count`](#53-get-v1active-jb-count)
6. مش هنستخدمه دلوقتي
   - [6.1 `GET /v1/ats-organizations`](#61-get-v1ats-organizations)
   - [6.2 `GET /v1/ats-organizations-advanced`](#62-get-v1ats-organizations-advanced)
   - [6.3 `GET /v1/location-overrides`](#63-get-v1location-overrides)
   - [6.4 `GET /v1/location-migration-ats` و `-jb`](#64-get-v1location-migration-ats-و-get-v1location-migration-jb)
   - [6.5 `GET /openapi`](#65-get-openapi)
7. [طريقة كتابة البحث النصي](#7-طريقة-كتابة-البحث-النصي)
8. [الـ Enums](#8-الـ-enums)
9. [شكل الرد وحقول الوظيفة](#9-شكل-الرد-وحقول-الوظيفة)
10. [حاجات بتكلف فلوس أو بتبوظ في صمت](#10-حاجات-بتكلف-فلوس-أو-بتبوظ-في-صمت)
11. [المصادر](#11-المصادر)

---

## 1. الـ APIs اللي هنستخدمها

| الـ endpoint | بنستخدمه في إيه | بياخد من حصة الوظايف؟ |
|---|---|---|
| `GET /v1/active-ats` | سحب الوظايف الجديدة كل ليلة، والـ backfill أول مرة | **أيوه**، 1 لكل وظيفة راجعة |
| `GET /v1/expired-ats` | نعلّم الوظايف اللي اتقفلت `expired_at` | لأ |
| `GET /v1/modified-ats` | نحدّث الوظايف اللي اتعدلت عندهم | لأ |
| `GET /v1/active-ats-count` | نقيس حجم أي نطاق قبل ما نسحبه | لأ |
| `GET /v1/active-jb` + `expired-jb` + `active-jb-count` | LinkedIn. **اختياري، مستني قرار** | `active-jb` بس |

الباقي موجود في الـ spec ومتوثّق تحت، بس مش في خطة الـ engine دلوقتي.

---

## 2. الأساسيات

| | |
|---|---|
| Base URL | `https://data.fantastic.jobs` |
| المفتاح | header: `Authorization: Bearer YOUR_API_KEY` |
| كل الطلبات | `GET`، والبارامترز في الـ query string |
| اللستات | قيم مفصولة بـ comma: `source=workable,greenhouse` |
| التواريخ | ISO 8601 بتوقيت UTC: `2026-12-01T00:00:00` |

**الباقة بتاعتنا (Pro-100k، $250 في الشهر):**

| الحد | القيمة | لو عدّيناه |
|---|---|---|
| Jobs | 100,000 في الشهر | الـ API يكمّل، وكل وظيفة زيادة بـ $0.0025 |
| API Requests | 50,000 في الشهر | حد قاطع: كل الـ endpoints ترجع `403` لحد التجديد |
| Rate limit | 600 request في الدقيقة | `429` |

- الحصتين ما بيترحّلوش للشهر اللي بعده.
- الباقة دي فيها expired و modified و `ats-organizations-advanced`.
- الرقم الفعلي بتاعنا في صفحة الاشتراك في الـ dashboard.

**Headers بترجع مع كل رد ناجح (نتابع بيها الاستهلاك):**

| Header | معناه |
|---|---|
| `x-api-jobs-this-request` | الطلب ده خد كام وظيفة من الحصة. دقيق دايمًا |
| `x-api-jobs-remaining` | الباقي من حصة الوظايف. بيبقى سالب لما نعدّي الحصة |
| `x-api-jobs-limit` | حصة الوظايف كلها |
| `x-api-requests-remaining` | الباقي من حصة الـ requests |
| `x-api-requests-limit` | حصة الـ requests كلها |
| `x-api-next-billing-date` | ميعاد تجديد الحصتين (UTC) |

الـ `remaining` بيتأخر ثواني بعد كل طلب، فالعدّ يتعمل من `x-api-jobs-this-request`.

**الأخطاء:**

| الكود | معناه |
|---|---|
| `400` | بارامتر غلط أو ناقص. الرد `application/problem+json` وفيه `detail` بيقول الغلط واقتراح الاسم الصح |
| `403` | حصة خلصت (`"jobs"` أو `"api_requests"` meter) |
| `429` | عدّينا 600 في الدقيقة |
| `504` | الـ query خد وقت طويل (غالبًا بحث في الـ description على `6m`) |

الطلب اللي بيرجع خطأ ما بياخدش من حصة الوظايف.

---

## 3. كل الـ endpoints

| # | الـ endpoint | بيعمل إيه | حصة الوظايف | عدد البارامترز |
|---|---|---|---|---|
| 4.1 | `GET /v1/active-ats` | وظايف مواقع الشركات (ATS) | 1 لكل وظيفة | 46 |
| 4.2 | `GET /v1/expired-ats` | IDs الوظايف اللي اتقفلت | ببلاش | 1 |
| 4.3 | `GET /v1/modified-ats` | الوظايف اللي اتعدلت في آخر 24 ساعة | ببلاش | 47 |
| 4.4 | `GET /v1/active-ats-count` | عدد الوظايف اللي بتطابق الفلاتر | ببلاش | 39 |
| 5.1 | `GET /v1/active-jb` | وظايف LinkedIn و Wellfound و Y Combinator | 1 لكل وظيفة | 47 |
| 5.2 | `GET /v1/expired-jb` | IDs وظايف LinkedIn اللي اتقفلت | ببلاش | 1 |
| 5.3 | `GET /v1/active-jb-count` | عدد وظايف الـ job boards | ببلاش | 39 |
| 6.1 | `GET /v1/ats-organizations` | لستة كل الشركات | ببلاش | 2 |
| 6.2 | `GET /v1/ats-organizations-advanced` | تفاصيل الشركات (Beta) | ببلاش | 10 |
| 6.3 | `GET /v1/location-overrides` | جدول أسماء الأماكن | ببلاش | 2 |
| 6.4 | `GET /v1/location-migration-ats` | حقول المكان الجديدة لوظايف متخزنة (مؤقت) | ببلاش | 43 |
| 6.4 | `GET /v1/location-migration-jb` | نفس الفكرة للـ job boards (مؤقت) | ببلاش | 44 |
| 6.5 | `GET /openapi` | الـ spec نفسه، من غير مفتاح | ببلاش | 0 |

**المجموع:** 13 endpoint، و 64 بارامتر مختلف. "ببلاش" = بياخد 1 API Request بس.

---

## 4.1 `GET /v1/active-ats`

**الغرض:** وظايف مفتوحة من مواقع الشركات (58 ATS). ده مصدر الوظايف الأساسي.
**التكلفة:** 1 من حصة الوظايف لكل وظيفة راجعة، **في كل مرة ترجع** (حتى لو سحبناها قبل كده أو طلبناها بالـ `id`).
**الترتيب:** `date_posted` من الأحدث. مع `cursor` بيبقى `id` تصاعدي.

```bash
curl --get 'https://data.fantastic.jobs/v1/active-ats' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=24h' \
  --data-urlencode 'limit=1000' \
  --data-urlencode 'location="Egypt" OR "Saudi Arabia"' \
  --data-urlencode 'description_format=text' \
  --data-urlencode 'include_basic_organization_details=true'
```

### الصفحات والفترة

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `time_frame` **(required)** | string | `1h`, `24h`, `7d`, `6m` / `24h` | الفترة، محسوبة بوقت دخول الوظيفة عندهم. `6m` للـ backfill |
| `limit` | integer | 1–1000 / `100` | عدد الوظايف في الطلب |
| `offset` | integer | ≥ 0 | يتخطى كام نتيجة. بطيء في الصفحات العميقة |
| `cursor` | int64 | آخر `id` رجع | صفحات بالـ `id`. بيلغي `offset` وبيغيّر الترتيب |

### شكل الرد

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `description_format` | string | `text`, `html` | من غيره **مفيش description في الرد** |
| `include_basic_organization_details` | boolean | `false` | يضيف حقول الشركة (`org_linkedin_*`, `org_crunchbase_*`, `org_logo_permalink`) |
| `include_beta` | boolean | `false` | يضيف حقول `classification_*` (Beta، ممكن تتغير) |

### البحث النصي

الصيغة في [قسم 7](#7-طريقة-كتابة-البحث-النصي). لو بعتنا النسخة العادية والـ `_advanced` مع بعض، الـ `_advanced` بتكسب.

| parameter | type | بيعمل إيه |
|---|---|---|
| `title` | string | بحث في التايتل، بصيغة Google |
| `title_advanced` | string | بحث Boolean في التايتل |
| `description` | string | بحث في **التايتل والـ description مع بعض** |
| `description_advanced` | string | نفسه بصيغة Boolean. تقيل على `6m` |

### المكان

| parameter | type | القيم | بيعمل إيه |
|---|---|---|---|
| `location` | string | أسماء كاملة بالإنجليزي | بحث في `locations_normalized`. `Egypt` مش `EG` |
| `location_advanced` | string | صيغة Boolean | نفسه مع `&` و `!` والأقواس |
| `has_no_location` | boolean | `true` | الوظايف اللي ملهاش مكان بس. **ما يتجمعش مع `location`** (بيرجع صفر) |

### التواريخ

| parameter | type | بيعمل إيه |
|---|---|---|
| `date_posted_gte` | date-time | اتنشرت في التاريخ ده أو بعده |
| `date_posted_lt` | date-time | اتنشرت قبل التاريخ ده |
| `date_created_gte` | date-time | دخلت عندهم في التاريخ ده أو بعده |
| `date_created_lt` | date-time | دخلت عندهم قبل التاريخ ده |

### المصدر والشركة

| parameter | type | القيم | بيعمل إيه |
|---|---|---|---|
| `source` | string[] | [لستة الـ ATS](#ats-sources) | وظايف من ATS معيّن |
| `exclude_source` | string[] | نفس اللستة | يستبعد ATS |
| `organization` | string[] | اسم الشركة | **exact وحساس للحروف** (`nvidia` ≠ `NVIDIA`) |
| `exclude_organization` | string[] | اسم الشركة | يستبعد، نفس القواعد |
| `organization_advanced` | string | صيغة Boolean | بحث مرن في اسم الشركة |
| `organization_slug` | string[] | الـ slug بتاع LinkedIn | exact. أضمن من الاسم |
| `exclude_organization_slug` | string[] | slug | يستبعد |
| `domain` | string[] | `nvidia.com` | بدومين الشركة (`domain_derived`) |
| `exclude_domain` | string[] | دومين | يستبعد |
| `organization_industry` | string[] | اسم LinkedIn industry | exact وحساس للحروف، حوالي 400 قيمة |
| `exclude_organization_industry` | string[] | نفسه | يستبعد |
| `organization_size` | string[] | [Company size](#company-size) | حجم الشركة بالـ bucket |
| `organization_headcount_gte` | integer | | عدد الموظفين ≥ |
| `organization_headcount_lt` | integer | | عدد الموظفين < |
| `organization_funding_gte` | int64 | USD | التمويل ≥ (Crunchbase) |
| `organization_funding_lt` | int64 | USD | التمويل < |
| `organization_agency` | string | `only`, `exclude` | شركات التوظيف بس، أو من غيرها |

### فلاتر الـ AI

| parameter | type | القيم | بيعمل إيه |
|---|---|---|---|
| `ai_experience_level` | string[] | `0-2`, `2-5`, `5-10`, `10+` | سنين الخبرة المطلوبة |
| `ai_work_arrangement` | string[] | [Work arrangement](#work-arrangement) | remote / hybrid / on-site |
| `ai_employment_type` | string[] | [Employment type](#employment-type) | نوع الشغل. overlap match |
| `ai_language` | string[] | [Languages](#languages) | لغة الإعلان (حقل `ai_job_language`) |
| `ai_education` | string[] | [Education](#education) | التعليم المطلوب أو المفضّل. overlap match |
| `ai_taxonomies_a` | string[] | [Taxonomies](#taxonomies) | المجال. يطابق لو **أي** تصنيف للوظيفة في اللستة |
| `ai_taxonomies_a_primary` | string[] | نفس اللستة | يطابق التصنيف **الأول** بس (أدق) |
| `exclude_ai_taxonomies_a` | string[] | نفس اللستة | يستبعد لو أي تصنيف في اللستة |
| `ai_visa_sponsorship` | string | `only`, `exclude` | اللي فيها visa sponsorship بس، أو من غيرها |
| `has_salary` | boolean | `true` | اللي فيها مرتب بس (خام أو AI) |

### تحديد وظايف بعينها

| parameter | type | بيعمل إيه |
|---|---|---|
| `id` | int64[] | وظايف بالـ `id` بتاع Fantastic. **بتتحسب من الحصة تاني** |

**الرد:** array من [`ActiveAtsJob`](#9-شكل-الرد-وحقول-الوظيفة).

---

## 4.2 `GET /v1/expired-ats`

**الغرض:** IDs الوظايف اللي اتقفلت. نطابقها بالـ `id` اللي عندنا ونعلّمها `expired_at`.
**التكلفة:** ببلاش (1 API Request). كل الـ ATS بيتشيّك عليها.

```bash
curl --get 'https://data.fantastic.jobs/v1/expired-ats' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=1d'
```

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `time_frame` **(required)** | string | `1h`, `1d`, `1m`, `6m` / `1d` | الفترة |

| القيمة | معناها |
|---|---|
| `1h` | آخر ساعة، متحركة |
| `1d` | اليوم اللي فات (UTC) كله. بيتحدّث مرة واحدة **01:00 UTC**. مش آخر 24 ساعة |
| `1m` | آخر 31 يوم. للمراجعة الأسبوعية أو بعد عطل |
| `6m` | آخر 6 شهور. ضخم جدًا، للطوارئ بس |

**الرد:** array من أرقام (`int64`)، مفيش objects. مفيش فلاتر ولا صفحات.

---

## 4.3 `GET /v1/modified-ats`

**الغرض:** الوظايف اللي حقل فيها اتغيّر في **آخر 24 ساعة** (تايتل، description، مكان، مرتب...).
**التكلفة:** ببلاش (1 API Request)، والوظيفة راجعة كاملة.
**الترتيب:** `date_modified` من الأحدث.

```bash
curl --get 'https://data.fantastic.jobs/v1/modified-ats' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'limit=1000' \
  --data-urlencode 'description_format=text'
```

**البارامترز:** نفس [`/v1/active-ats`](#41-get-v1active-ats) بالفروق دي:

| الفرق | parameter | type | بيعمل إيه |
|---|---|---|---|
| مش موجود | `time_frame` | | الفترة ثابتة: آخر 24 ساعة |
| زيادة | `date_modified_gte` | date-time | اتعدلت في التاريخ ده أو بعده |
| زيادة | `date_modified_lt` | date-time | اتعدلت قبل التاريخ ده |

**الرد:** array من `ModifiedAtsJob`، نفس حقول `ActiveAtsJob`. `modified_fields` بيقول إيه اللي اتغير.

---

## 4.4 `GET /v1/active-ats-count`

**الغرض:** عدد الوظايف اللي بتطابق الفلاتر، من غير ما نسحبها. نقيس بيه النطاق قبل الـ backfill.
**التكلفة:** ببلاش (1 API Request). مش معمول للاستخدام المتكرر، وبيعمل timeout بعد 60 ثانية.

```bash
curl --get 'https://data.fantastic.jobs/v1/active-ats-count' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=1m' \
  --data-urlencode 'location="Egypt"'
```

**البارامترز:** نفس فلاتر [`/v1/active-ats`](#41-get-v1active-ats) بالفروق دي:

| الفرق | parameter | ملاحظة |
|---|---|---|
| متغيّر | `time_frame` | القيم: `1h`, `24h`, `7d`, `1m`, `6m`. الـ default `1m`، ومش required |
| مش موجود | `limit`, `offset`, `cursor` | مفيش صفحات |
| مش موجود | `description_format`, `include_basic_organization_details`, `include_beta` | مفيش وظايف في الرد |
| مش موجود | `id` | |

- `1m` = كل اللي دخل في آخر 31 يوم **حتى اللي اتقفل**. ده مقياس الاستهلاك الشهري.
- الباقي (`1h`, `24h`, `7d`, `6m`) = المفتوح دلوقتي بس. `6m` = حجم الـ backfill.
- `description` و `description_advanced` مش متاحين مع `6m`.

**الرد:** `{ "count": 12345 }`

---

## 5.1 `GET /v1/active-jb`

**الحالة:** اختياري، مستني قرار (LinkedIn مصر).
**الغرض:** وظايف الـ job boards: `linkedin`, `wellfound`, `ycombinator`.
**التكلفة:** 1 من حصة الوظايف لكل وظيفة راجعة.

```bash
curl --get 'https://data.fantastic.jobs/v1/active-jb' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=24h' \
  --data-urlencode 'source=linkedin' \
  --data-urlencode 'location="Egypt"' \
  --data-urlencode 'exclude_ats_duplicate=true'
```

**البارامترز:** نفس [`/v1/active-ats`](#41-get-v1active-ats) بالفروق دي:

| الفرق | parameter | type | القيم | بيعمل إيه |
|---|---|---|---|---|
| مش موجود | `include_basic_organization_details` | | | حقول الشركة بترجع لوحدها |
| مش موجود | `domain`, `exclude_domain` | | | |
| مش موجود | `organization_funding_gte`, `organization_funding_lt` | | | |
| متغيّر | `source`, `exclude_source` | string[] | `linkedin`, `wellfound`, `ycombinator` | |
| متغيّر | `description`, `description_advanced` | string | | **مش متاحين مع `time_frame=6m`** |
| متغيّر | `include_beta` | boolean | | مفيش حقول beta في الـ job boards |
| زيادة | `exclude_ats_duplicate` | boolean | `true` | يشيل اللي موجود أصلًا في `active-ats`. لازم لو بنسحب الاتنين |
| زيادة | `direct_apply` | string | `only`, `exclude` | التقديم جوه البورد نفسه (Easy Apply) |
| زيادة | `seniority` | string[] | [Seniority](#seniority-linkedin) | مستوى LinkedIn. حساس للحروف |
| زيادة | `linkedin_id` | int64[] | | بالـ ID بتاع LinkedIn |
| زيادة | `exclude_recruiter_fields` | boolean | `true` | يشيل `recruiter_name`, `recruiter_title`, `recruiter_url` |
| زيادة، **deprecated** | `employment_type` | string[] | قيم خام | **هيتشال 22 فبراير 2027.** نستخدم `ai_employment_type` |

**الرد:** array من `ActiveJbJob`.

---

## 5.2 `GET /v1/expired-jb`

**الحالة:** اختياري، مع 5.1.
**الغرض:** IDs وظايف الـ job boards اللي اتقفلت.
**التكلفة:** ببلاش (1 API Request).
**التغطية:** **LinkedIn بس.** `wellfound` و `ycombinator` عمرهم ما يظهروا هنا.

```bash
curl --get 'https://data.fantastic.jobs/v1/expired-jb' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=1d'
```

**البارامترز والرد:** نفس [`/v1/expired-ats`](#42-get-v1expired-ats) بالظبط (`time_frame` بس).

---

## 5.3 `GET /v1/active-jb-count`

**الحالة:** اختياري، مع 5.1.
**الغرض:** عدد وظايف الـ job boards اللي بتطابق الفلاتر.
**التكلفة:** ببلاش (1 API Request).

```bash
curl --get 'https://data.fantastic.jobs/v1/active-jb-count' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=1m' \
  --data-urlencode 'source=linkedin' \
  --data-urlencode 'location="Egypt"'
```

**البارامترز:** نفس فلاتر [`/v1/active-jb`](#51-get-v1active-jb) بالفروق دي:

| الفرق | parameter | ملاحظة |
|---|---|---|
| متغيّر | `time_frame` | `1h`, `24h`, `7d`, `1m`, `6m`. الـ default `1m` |
| مش موجود | `limit`, `offset`, `cursor` | |
| مش موجود | `description_format`, `include_beta`, `exclude_recruiter_fields` | |
| مش موجود | `employment_type` (الخام), `id` | `linkedin_id` موجود |

**الرد:** `{ "count": 12345 }`

---

## 6.1 `GET /v1/ats-organizations`

**الحالة:** مش هنستخدمه دلوقتي. ينفع بعدين لـ autocomplete "Dream companies".
**الغرض:** لستة كل الشركات اللي بيتابعوها. بتتحدّث كل يوم 02:00 UTC. الحجم حوالي 50MB.
**التكلفة:** ببلاش (1 API Request).

```bash
curl --get 'https://data.fantastic.jobs/v1/ats-organizations' \
  --header 'Authorization: Bearer YOUR_API_KEY'
```

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `format` | string | `json`, `csv` / `json` | شكل الرد |
| `apiKey` | string | | المفتاح في الـ URL، للتحميل من المتصفح بس. **ما نستخدمهوش في الكود** |

**الرد:** array من `Organization`: `organization`, `domain_derived`, `org_linkedin_slug`, `org_linkedin_name`, `org_linkedin_industry`, `org_linkedin_headcount`, `org_linkedin_headquarters`.

---

## 6.2 `GET /v1/ats-organizations-advanced`

**الحالة:** مش هنستخدمه دلوقتي. **Beta**: الأسماء والشكل ممكن يتغيروا من غير إنذار.
**الغرض:** تفاصيل الشركة: LinkedIn، تمويل Crunchbase، تقييمات Glassdoor، أخبار. بيتحدّث يوم 1 في الشهر.
**التكلفة:** ببلاش (1 API Request). 100 شركة في الصفحة كحد أقصى.

```bash
curl --get 'https://data.fantastic.jobs/v1/ats-organizations-advanced' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'linkedin_slug=vodafone,careem'
```

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `limit` | integer | 1–100 / `100` | عدد الشركات |
| `offset` | integer | ≥ 0 | الصفحات |
| `linkedin_slug` | string[] | | شركات بالـ slug. الأضمن |
| `linkedin_name` | string[] | | بالاسم. exact وحساس للحروف |
| `include_crunchbase_funding_and_investment` | boolean | `false` | يضيف جولات التمويل |
| `include_linkedin_headcount_timeseries` | boolean | `false` | يضيف عدد الموظفين عبر الوقت |
| `include_linkedin_followers_timeseries` | boolean | `false` | يضيف المتابعين عبر الوقت |
| `include_linkedin_estimated_revenue_timeseries` | boolean | `false` | يضيف الإيراد التقديري عبر الوقت |
| `include_news_articles` | boolean | `false` | يضيف الأخبار |
| `include_glassdoor_reviews` | boolean | `false` | يضيف تقييمات الموظفين |

**الرد:** array من `OrganizationAdvanced` (56 حقل). الربط مع الوظايف بـ `org_linkedin_slug`.

---

## 6.3 `GET /v1/location-overrides`

**الحالة:** مش هنستخدمه دلوقتي.
**الغرض:** جدول أسماء الأماكن بتاعهم (geocode.earth). يلزم بس لو عملنا geocoding بنفسنا. الحجم حوالي 35MB.
**التكلفة:** ببلاش (1 API Request).

```bash
curl --get 'https://data.fantastic.jobs/v1/location-overrides' \
  --header 'Authorization: Bearer YOUR_API_KEY'
```

| parameter | type | القيم / default | بيعمل إيه |
|---|---|---|---|
| `format` | string | `json`, `csv` / `json` | شكل الرد |
| `apiKey` | string | | للتحميل من المتصفح بس |

**الرد:** array من `LocationOverride`: `gid`, `type`, `country_a`, `canonical_name`, `seen_names`, `override_name`, `updated_at`.

---

## 6.4 `GET /v1/location-migration-ats` و `GET /v1/location-migration-jb`

**الحالة:** مش هنستخدمه. **مؤقت، هيتقفل 22 فبراير 2027.** معمول للي عنده وظايف متخزنة بحقول المكان القديمة، وإحنا هنبدأ بالجديدة.
**الغرض:** يرجّع `id` وحقول المكان الجديدة والقديمة بس.
**التكلفة:** ببلاش (1 API Request)، والوظايف الراجعة **ما بتتحسبش** من الحصة.

```bash
curl --get 'https://data.fantastic.jobs/v1/location-migration-ats' \
  --header 'Authorization: Bearer YOUR_API_KEY' \
  --data-urlencode 'time_frame=6m' \
  --data-urlencode 'id=8123456,8123457'
```

**البارامترز:**

| الـ endpoint | نفس | مش موجود |
|---|---|---|
| `/v1/location-migration-ats` | [`/v1/active-ats`](#41-get-v1active-ats) | `description_format`, `include_basic_organization_details`, `include_beta` |
| `/v1/location-migration-jb` | [`/v1/active-jb`](#51-get-v1active-jb) | `description_format`, `exclude_recruiter_fields`, `include_beta` |

**الرد:** `id`, `locations_normalized`, `locations_normalized_structured`، وحقول `*_derived` القديمة.

---

## 6.5 `GET /openapi`

**الحالة:** مش في الـ engine. مصدر الملف ده.
**الغرض:** الـ OpenAPI spec كـ JSON. من غير مفتاح ومن غير بارامترز.

```bash
curl 'https://data.fantastic.jobs/openapi'
```

---

## 7. طريقة كتابة البحث النصي

**العادي** (`title`, `description`, `location`): زي Google.

| الصيغة | معناها |
|---|---|
| `software engineer` | الكلمتين الاتنين موجودين |
| `"software engineer"` | الجملة بالظبط |
| `software OR engineer` | أي واحدة |
| `-engineer` | من غير الكلمة دي |

**الـ `_advanced`** (`title_advanced`, `description_advanced`, `location_advanced`, `organization_advanced`): Boolean.

| الرمز | معناه | مثال |
|---|---|---|
| `&` | AND | `senior & python` |
| `\|` | OR | `python \| rust` |
| `!` | NOT | `!marketing` |
| `<->` | كلمة وراها كلمة | `project <-> manager` |
| `( )` | تجميع | `(AI \| robotics) & !marketing` |
| `:*` | بداية كلمة | `manag:*` = manager, management |
| `'...'` | جملة من كذا كلمة | `'machine learning'` |

**المكان:**
- أسماء كاملة بالإنجليزي: `United Arab Emirates` مش `UAE`، و `Egypt` مش `EG`.
- كذا دولة: `location="Egypt" OR "Saudi Arabia"`.
- مع استبعاد: `location_advanced='Germany & !(Berlin | Munich)'`.

**اللستات:** أي قيمة فيها comma أو أقواس تتحط بين `" "` لوحدها: `organization="4imprint, Inc."`. و `&` جوه القيمة لازم تتعمل encode (`%26`)، والـ HTTP client بيعملها لوحده.

---

## 8. الـ Enums

### Experience level
`ai_experience_level`: `0-2`, `2-5`, `5-10`, `10+` (سنين).

### Work arrangement
`ai_work_arrangement`:

| القيمة | معناها |
|---|---|
| `On-site` | من المكتب بس |
| `Hybrid` | بين المكتب والبيت |
| `Remote OK` | remote كامل، وفيه مكتب متاح |
| `Remote Solely` | remote كامل، مفيش مكتب |

### Employment type
`ai_employment_type`: `FULL_TIME`, `PART_TIME`, `CONTRACTOR`, `TEMPORARY`, `INTERN`, `VOLUNTEER`, `PER_DIEM`, `OTHER`.

### Education
`ai_education`: `high school`, `associate degree`, `bachelor degree`, `professional certificate`, `postgraduate degree`.

### Visa / agency / direct apply
`ai_visa_sponsorship`, `organization_agency`, `direct_apply`: `only`, `exclude`. من غير البارامتر = الاتنين.

### Company size
`organization_size`: `1`, `2-10`, `11-50`, `51-200`, `201-500`, `501-1000`, `1001-5000`, `5001-10000`, `10001+`.

### Taxonomies
`ai_taxonomies_a`, `ai_taxonomies_a_primary`, `exclude_ai_taxonomies_a` (33 قيمة):

`Technology`, `Healthcare`, `Management & Leadership`, `Finance & Accounting`, `Human Resources`, `Sales`, `Marketing`, `Customer Service & Support`, `Education`, `Legal`, `Engineering`, `Science & Research`, `Trades`, `Construction`, `Manufacturing`, `Logistics`, `Creative & Media`, `Hospitality`, `Environmental & Sustainability`, `Retail`, `Data & Analytics`, `Software`, `Energy`, `Agriculture`, `Social Services`, `Administrative`, `Government & Public Sector`, `Art & Design`, `Food & Beverage`, `Transportation`, `Consulting`, `Sports & Recreation`, `Security & Safety`.

### Languages
`ai_language` (75 قيمة):

`English`, `French`, `German`, `Spanish`, `Portuguese`, `Dutch`, `Italian`, `Swedish`, `Polish`, `Traditional Chinese`, `Chinese`, `Finnish`, `Japanese`, `Norwegian`, `Danish`, `Hungarian`, `Czech`, `Lithuanian`, `Greek`, `Romanian`, `Ukrainian`, `Korean`, `Indonesian`, `Turkish`, `Catalan`, `Hebrew`, `Slovak`, `Thai`, `Georgian`, `Latvian`, `Russian`, `Croatian`, `Vietnamese`, `Bulgarian`, `Slovenian`, `Serbian`, `Estonian`, `Azerbaijani`, `Arabic`, `Bosnian`, `Armenian`, `Malay`, `Icelandic`, `Afrikaans`, `Macedonian`, `Kazakh`, `Lao`, `Welsh`, `Mongolian`, `Tamil`, `Basque`, `Irish`, `Bengali`, `Albanian`, `Luxembourgish`, `Hindi`, `Kannada`, `Filipino`, `Odia`, `Burmese`, `Persian`, `Khmer`, `Urdu`, `Galician`, `Kurdish`, `Maltese`, `Marathi`, `Punjabi`, `Sinhala`, `Telugu`, `Tigrinya`, `Uzbek`, `Gujarati`, `Nepali`, `Inuvialuktun`.

### ATS sources
`source`, `exclude_source` على `active-ats` (58 قيمة، وبيزيدوا):

`adp`, `applicantpro`, `ashby`, `avature`, `bamboohr`, `brassring`, `breezy`, `careerplug`, `comeet`, `csod`, `dayforce`, `deel`, `dover`, `eightfold`, `firststage`, `freshteam`, `gem`, `gohire`, `greenhouse`, `hibob`, `hirebridge`, `hirehive`, `hireology`, `hiringthing`, `icims`, `isolved`, `jazzhr`, `jobvite`, `join.com`, `kula`, `lever.co`, `manatal`, `oraclecloud`, `pageup`, `paradox`, `paycom`, `paycor`, `paylocity`, `personio`, `phenompeople`, `pinpoint`, `polymer`, `recruitee`, `recooty`, `rippling`, `rival`, `smartrecruiters`, `successfactors`, `talentreef`, `taleo`, `teamtailor`, `trakstar`, `trinet`, `ultipro`, `werecruit`, `workable`, `workday`, `zoho`.

### Job board sources
`source`, `exclude_source` على `active-jb`: `linkedin`, `wellfound`, `ycombinator`.

### Seniority (LinkedIn)
`seniority` على `active-jb`: `Internship`, `Entry level`, `Associate`, `Mid-Senior level`, `Director`, `Executive`, `Not Applicable`. الإعلانات اللي مش بالإنجليزي ممكن تبقى بلغتها.

### Industries
`organization_industry`: أسماء LinkedIn، حوالي 400. اللستة الكاملة: https://fantastic.jobs/article/linkedin-industries (**unconfirmed**: ما اتنقلتش هنا).

### Salary unit
حقل `ai_salary_unit_text`: `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR`.

---

## 9. شكل الرد وحقول الوظيفة

**الشكل:** JSON array مباشرة. مفيش wrapper ولا `total` ولا `next`.

**الصفحات:**
1. نبعت `limit=1000`.
2. لو رجع 1000، نبعت تاني بـ `offset` أكبر بـ 1000 (أو `cursor` = آخر `id`).
3. نقف لما يرجع أقل من الـ `limit`.

للـ backfill الكبير `cursor` أحسن. ما نخلطش `cursor` و `offset` في نفس السحبة.

**حقول `ActiveAtsJob`** (84 حقل، منهم 11 deprecated). دايمًا موجودين: `id`, `title`, `url`, `source`, `source_type`, `date_created`.

| المجموعة | الحقول |
|---|---|
| أساسي | `id`, `title`, `url`, `organization`, `organization_url` |
| المصدر | `source`, `source_type`, `source_domain`, `source_slug`, `domain_derived` |
| التواريخ | `date_posted`, `date_created`, `date_valid_through`, `date_modified`, `modified_fields` |
| الـ description | `description_text`, `description_html` (حسب `description_format`) |
| المكان | `locations`, `locations_alt`, `locations_normalized`, `locations_normalized_structured`, `location_type`, `location_requirements` |
| خام من الإعلان | `salary`, `employment_type` |
| AI: الشغل | `ai_experience_level`, `ai_work_arrangement`, `ai_work_arrangement_office_days`, `ai_employment_type`, `ai_working_hours`, `ai_job_language`, `ai_visa_sponsorship`, `ai_education` |
| AI: الـ remote | `ai_remote_location`, `ai_remote_location_normalized` |
| AI: المرتب | `ai_salary_currency`, `ai_salary_value`, `ai_salary_min_value`, `ai_salary_max_value`, `ai_salary_unit_text` |
| AI: المحتوى | `ai_key_skills`, `ai_keywords`, `ai_taxonomies_a`, `ai_core_responsibilities`, `ai_requirements_summary`, `ai_benefits`, `ai_hiring_manager_name`, `ai_hiring_manager_email_address` |
| الشركة (دايمًا) | `org_linkedin_slug` |
| الشركة (مع `include_basic_organization_details`) | `org_linkedin_id`, `org_linkedin_name`, `org_linkedin_website`, `org_linkedin_industry`, `org_linkedin_headcount`, `org_linkedin_size`, `org_linkedin_followers`, `org_linkedin_headquarters`, `org_linkedin_locations`, `org_linkedin_type`, `org_linkedin_founded_date`, `org_linkedin_slogan`, `org_linkedin_description`, `org_linkedin_specialties`, `org_linkedin_recruitment_agency_derived`, `org_crunchbase_categories`, `org_crunchbase_total_investment`, `org_logo_permalink` |
| Beta (مع `include_beta`) | `classification_isco`, `classification_onet`, `classification_soc`, `classification_lightcast_occupation`, `classification_lightcast_title`, `classification_lightcast_skills` |

**`locations_normalized_structured`** (عنصر لكل مكان، 32 حقل): `lat`, `lon`، وبعدين لكل مستوى اسم + اختصار (`_a`) + `_gid`: `borough`, `locality` (المدينة), `localadmin`, `county`, `macrocounty`, `region`, `macroregion`, `dependency`, `country`، ومعاهم `country_code`, `continent`, `continent_gid`.

**حقول deprecated (ما نبنيش عليها):**

| الحقل | هيتشال | البديل |
|---|---|---|
| `locations_derived_structured` | **21 ديسمبر 2026** | `locations_normalized_structured` |
| `locations_derived`, `cities_derived`, `counties_derived`, `regions_derived`, `countries_derived`, `lats_derived`, `lngs_derived` | 22 فبراير 2027 | `locations_normalized` / `locations_normalized_structured` |
| `timezones_derived` | 22 فبراير 2027 | مفيش. نحسبه من `lat` / `lon` |
| `ai_remote_location_derived` | 22 فبراير 2027 | `ai_remote_location_normalized` |
| `organization_logo` | 22 فبراير 2027 | `org_logo_permalink` |

**`ActiveJbJob` قدام `ActiveAtsJob`:**
- **زيادة:** `linkedin_id`, `seniority`, `direct_apply`, `ats_duplicate`, `recruiter_name`, `recruiter_title`, `recruiter_url`, `no_jb_schema`.
- **مش موجود:** `date_modified`, `modified_fields`, `domain_derived`, `locations_alt`, `source_slug`, `org_linkedin_name`, `org_logo_permalink`, `org_crunchbase_*`, `classification_*`.

المثال الكامل لوظيفة: [fantastic-reference.md](fantastic-reference.md) قسم 2.10 (اتكتب 5 ديسمبر، قبل حقول المكان الجديدة).

---

## 10. حاجات بتكلف فلوس أو بتبوظ في صمت

**فلوس:**
1. **كل وظيفة راجعة بتتحسب كل مرة.** سحب متداخل، إعادة سحب، أو طلب بالـ `id` = ندفع تاني. ومفيش استرجاع.
2. **`24h` لازم يتطلب في نفس الساعة كل يوم**، و `1h` كل ساعة. غير كده هنفوّت وظايف أو نكرر.
3. **الفترة بوقت دخول الوظيفة عندهم، مش وقت نشرها.** و `1h` و `24h` متأخرين ساعة: طلب الساعة 09:15 بيرجع لحد 08:00.
4. **حصة الـ requests حد قاطع.** لما تخلص، كل الـ endpoints ترجع `403` (حتى expired). `limit=1000` بيقلل عدد الطلبات.
5. **فوق 100,000 وظيفة الـ API ما بيقفش**، بيحاسب. لازم سقف من عندنا.

**بتبوظ في صمت:**
6. **من غير `description_format` مفيش description**، ومن غير `include_basic_organization_details` مفيش حقول شركة.
7. **`organization` و `organization_industry` و `seniority`: exact وحساسين للحروف.** غلطة في حرف = صفر نتايج من غير خطأ.
8. **`location` أسماء كاملة بالإنجليزي بس.** `UAE` أو `EG` = صفر نتايج.
9. **`has_no_location=true` مع `location` = صفر نتايج دايمًا.** الوظايف اللي ملهاش مكان محتاجة طلب لوحدها.
10. **`cursor` بيلغي `offset` وبيغيّر الترتيب.** نختار واحد.
11. **`expired` بتاع `1d` مش آخر 24 ساعة:** هو اليوم اللي فات (UTC)، وبيجهز 01:00 UTC. لو يوم اتفوّت نرجع لـ `1m`.
12. **`expired-jb` لـ LinkedIn بس.** Wellfound و Y Combinator ما بيتقفلوش عندهم أبدًا.
13. **`ai_visa_sponsorship` مبني على كلام الإعلان.** شركات كتير بتعمل visa من غير ما تكتب.
14. **`ai_education` و `ai_employment_type` و `ai_taxonomies_a`: overlap match.** `bachelor degree` ما بيجيبش الوظايف اللي طالبة `high school` بس.
15. **`description` بيدوّر في التايتل كمان.** وعلى `6m` ممكن يعمل `504` (وعلى `active-jb` والـ count مش متاح أصلًا).
16. **`modified-ats` آخر 24 ساعة بس.** ليلة فايتة = تعديلات ضايعة.
17. **`locations_derived_structured` هيتشال 21 ديسمبر 2026**، وباقي `*_derived` يوم 22 فبراير 2027.
18. **`modified_fields`:** الـ spec بيقول "Only returned when `time_frame=6m`" على `active-ats`. **unconfirmed** لحد ما نشوف رد حقيقي.
19. **`html` بييجي خام من المصدر.** لازم sanitize قبل العرض.

---

## 11. المصادر

| | |
|---|---|
| الـ spec (مصدر الأسماء والأنواع والقيم) | https://data.fantastic.jobs/openapi |
| صفحات الـ API | https://developer.fantastic.jobs/api/new-jobs |
| الباقات والحدود والـ headers | https://developer.fantastic.jobs/documentation/credit-usage |
| المفتاح | https://developer.fantastic.jobs/documentation/authentication |
| طريقة السحب اللي ناصحين بيها | https://developer.fantastic.jobs/documentation/recommended-strategy |
| المكان | https://developer.fantastic.jobs/documentation/nuances-of-location-search |
| البحث المتقدم | https://developer.fantastic.jobs/documentation/advanced-searching-guide |
| التغييرات | https://developer.fantastic.jobs/changelog |

**الفرق عن [fantastic-reference.md](fantastic-reference.md) (5 ديسمبر):**
- بحث `location` بقى على `locations_normalized`، مش `locations_derived`.
- حقول جديدة: `locations_normalized`, `locations_normalized_structured`, `ai_remote_location_normalized`.
- 3 endpoints جداد: `location-overrides`, `location-migration-ats`, `location-migration-jb`.
