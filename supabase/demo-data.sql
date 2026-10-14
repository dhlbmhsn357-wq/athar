-- ============================================================
-- أثر — بيانات عرض جاهزة (للشرح للفريق)
--
-- بيضيف سيناريو كامل بيغطي كل شاشة في المنصة:
--   ٧ حالات في مراحل مختلفة (جديدة · قيد البحث · بانتظار اللجنة · معتمدة)
--   مساعدات شهرية: اتسلّمت · اتسلّم جزء · متأخرة · ومساعدة لمرة واحدة
--   ٧ متبرعين: دفع كامل · جزئي · متأخر · مقدّم · بيبدأ الشهر الجاي ·
--     لمرة واحدة · وتبرع من حد مش متسجّل
--   مخزن: ٥ أصناف باستلام وصرف لأسر وجهات
--   مصروف عام، ومهام (منها متأخرة)
--
-- كل حاجة بتتسجّل من نفس الدوال اللي الشاشات بتستخدمها وباسم المدير،
-- فالأرقام والإيصالات والسجلات متطابقة زي الاستخدام الحقيقي.
--
-- التشغيل: Supabase → SQL Editor → اكتب اسم المستخدم بتاعك تحت → Run
-- لو اتشغّل مرتين بيرفض (مابيكرّرش البيانات).
-- ============================================================

do $$
declare
  -- ===== عدّل هنا =====
  admin_username text := 'mohsen';   -- اسم المستخدم بتاعك (من غير @athar.local)
  -- ====================
  me uuid;
  mode text;
  cur text := to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM');
  nxt text := to_char((date_trunc('month', now() at time zone 'Africa/Cairo') + interval '1 month'), 'YYYY-MM');
  a_east uuid; a_west uuid; a_south uuid; a_north uuid; a_ezba uuid;
  f1 uuid; f2 uuid; f3 uuid; f4 uuid; f5 uuid; f6 uuid; f7 uuid;
  d_sayed uuid; d_hala uuid; d_tarek uuid; d_nile uuid; d_karim uuid; d_mona uuid;
  i_blanket uuid; i_carton uuid; i_fridge uuid; i_chair uuid; i_bag uuid;
  sadaqa uuid;
  due uuid;
begin
  select p.id into me from profiles p
   where p.username = lower(btrim(admin_username)) and p.deleted_at is null;
  if me is null then raise exception 'مفيش حساب باسم «%» — اكتب اسم المستخدم اللي بتدخل بيه', admin_username; end if;
  if not exists (select 1 from user_roles where user_id = me and role = 'admin') then
    raise exception 'الحساب «%» مش مدير', admin_username;
  end if;
  if exists (select 1 from donors where name = 'الحاج سيد عبد الرحمن' and deleted_at is null) then
    raise exception 'بيانات العرض متضافة قبل كده — مش هتتكرر';
  end if;

  -- كل الدوال بعد كده بتشوف المدير هو اللي بيعمل
  perform set_config('request.jwt.claim.sub', me::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true);

  select id into sadaqa from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1;

  -- المناطق: الموجودة، أو بنضيف لو ناقصة
  select id into a_east  from areas where name = 'الحي الشرقي' and deleted_at is null limit 1;
  select id into a_west  from areas where name = 'الحي الغربي' and deleted_at is null limit 1;
  select id into a_south from areas where name = 'الحي القبلي' and deleted_at is null limit 1;
  select id into a_north from areas where name = 'الحي البحري' and deleted_at is null limit 1;
  select id into a_ezba  from areas where name = 'العزبة' and deleted_at is null limit 1;
  if a_east is null then insert into areas (name) values ('الحي الشرقي') returning id into a_east; end if;
  if a_west is null then insert into areas (name) values ('الحي الغربي') returning id into a_west; end if;
  if a_south is null then insert into areas (name) values ('الحي القبلي') returning id into a_south; end if;
  if a_north is null then insert into areas (name) values ('الحي البحري') returning id into a_north; end if;
  if a_ezba is null then insert into areas (name) values ('العزبة') returning id into a_ezba; end if;

  -- ========================================================
  -- الحالات
  -- ========================================================
  insert into families (head_name, national_id, phones, address, landmark, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('فاطمة عبد الرحمن السيد', '27805120102345', '{01012345671}', 'شارع المدرسة، بيت ١٤', 'جنب مسجد النور',
          a_east, 800, 'معاش الزوج', 'rented', 600, false, 'زوجها اتوفى من سنتين، و٤ أطفال في المدارس', me)
  returning id into f1;
  insert into family_members (family_id, name, relation, birth_date, is_orphan, education, created_by) values
    (f1, 'محمد', 'ابن', '2012-03-10', true, 'إعدادي', me),
    (f1, 'مريم', 'بنت', '2014-07-22', true, 'ابتدائي', me),
    (f1, 'أحمد', 'ابن', '2017-01-05', true, 'ابتدائي', me),
    (f1, 'جنى', 'بنت', '2020-11-30', true, null, me);

  insert into families (head_name, national_id, phones, address, landmark, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('سعيد محمود عبد الله', '25103050104421', '{01112345672}', 'العزبة، آخر الشارع الرئيسي', 'قدام الطاحونة',
          a_ezba, 0, null, 'owned', 0, false, 'عايش لوحده، سكر وضغط ومحتاج علاج شهري', me)
  returning id into f2;

  insert into families (head_name, national_id, phones, address, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('هناء إبراهيم عطية', '28909150103387', '{01212345673}', 'الحي الغربي، عمارة الأوقاف دور ٣',
          a_west, 1500, 'شغل في مشغل خياطة', 'rented', 1000, false, 'مطلقة ومعاها طفلين، النفقة متأخرة', me)
  returning id into f3;
  insert into family_members (family_id, name, relation, birth_date, education, created_by) values
    (f3, 'يوسف', 'ابن', '2015-05-18', 'ابتدائي', me),
    (f3, 'ملك', 'بنت', '2018-09-02', 'حضانة', me);

  insert into families (head_name, national_id, phones, address, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('محمود عبد العزيز حسن', '27311200101298', '{01512345674}', 'الحي القبلي، شارع الجمعية',
          a_south, 1200, 'شغل باليومية — متوقف بسبب المرض', 'family', 0, true, 'بيتعالج كيماوي في معهد الأورام', me)
  returning id into f4;
  insert into family_members (family_id, name, relation, birth_date, health_note, created_by) values
    (f4, 'سعاد', 'زوجة', '1980-02-14', null, me),
    (f4, 'خالد', 'ابن', '2009-06-01', null, me);

  insert into families (head_name, national_id, phones, address, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('سامية أحمد فرج', '28204010105566', '{01012345675}', 'الحي البحري، بجوار الوحدة الصحية',
          a_north, 900, 'بيع خضار', 'rented', 700, true, 'الزوج عامل بسيط ودخله مش ثابت', me)
  returning id into f5;
  insert into family_members (family_id, name, relation, birth_date, education, created_by) values
    (f5, 'عبد الله', 'زوج', '1979-08-20', null, me),
    (f5, 'آية', 'بنت', '2011-04-11', 'إعدادي', me),
    (f5, 'عمر', 'ابن', '2016-12-25', 'ابتدائي', me);

  insert into families (head_name, national_id, phones, address, area_id, monthly_income, income_source,
                        housing, rent, has_provider, notes, created_by)
  values ('رضا فتحي السيد', '28007070102233', '{01112345676}', 'الحي الشرقي، شارع السوق',
          a_east, 2000, 'سواق', 'rented', 900, true, 'عليه ديون إيصالات أمانة بسبب جهاز بنته', me)
  returning id into f6;
  insert into family_members (family_id, name, relation, birth_date, created_by) values
    (f6, 'نادية', 'زوجة', '1985-03-03', me);

  insert into families (head_name, phones, address, area_id, monthly_income, housing, notes, created_by)
  values ('منى عادل محمد', '{01212345677}', 'العزبة، بيت الحاج عادل', a_ezba, 0, 'family',
          'اتسجّلت من بلاغ جارتها — محتاجة زيارة', me)
  returning id into f7;

  -- التصنيفات
  insert into family_categories (family_id, category_id)
  select x.f, c.id from (values
      (f1, 'widow'), (f1, 'orphans'),
      (f2, 'elderly'), (f2, 'chronic'),
      (f3, 'divorced'),
      (f4, 'cancer'),
      (f5, 'poor'),
      (f6, 'debtor'),
      (f7, 'poor')) as x(f, code)
  join categories c on c.code = x.code and c.deleted_at is null;

  -- البحث الميداني (الحالات من ١ لـ ٦) — بيحوّلها «قيد البحث» لوحده
  insert into assessments (family_id, researcher_id, visit_date, answers, recommendation, created_by)
  values
    (f1, me, current_date - 12, '{"حالة السكن":"شقة إيجار أوضتين، رطوبة في الحيطان","الأجهزة":"ثلاجة قديمة بس","الديون":"إيجار شهرين متأخر"}',
     'مساعدة شهرية نقدية + كرتونة وبطاطين للشتا', me),
    (f2, me, current_date - 11, '{"حالة السكن":"بيت قديم ملك، السقف محتاج ترميم","الأجهزة":"لا يوجد","الديون":"لا يوجد"}',
     'علاج شهري + كرسي متحرك', me),
    (f3, me, current_date - 10, '{"حالة السكن":"شقة إيجار","الأجهزة":"أجهزة أساسية","الديون":"إيجار ٣ شهور"}',
     'مساعدة شهرية نقدية لحد ما النفقة تنتظم', me),
    (f4, me, current_date - 9, '{"حالة السكن":"عايش مع أهله","الأجهزة":"أساسية","الديون":"ديون علاج"}',
     'مساعدة علاج عاجلة لمرة واحدة', me),
    (f5, me, current_date - 4, '{"حالة السكن":"أوضة وصالة إيجار","الأجهزة":"تلاجة وغسالة عادية","الديون":"لا يوجد"}',
     'كرتونة شهرية — ترفع للجنة', me),
    (f6, me, current_date - 2, '{"حالة السكن":"شقة إيجار","الأجهزة":"أساسية","الديون":"إيصالات أمانة ١٥ ألف"}',
     'محتاج تقييم تاني للديون قبل القرار', me);

  -- الاعتماد: من غير ما نغيّر إعداد الجمعية في الآخر
  select approval_mode() into mode;
  update settings set value = '"direct"' where key = 'approval_mode';
  perform decide_family(f1, true, 'أرملة و٤ أيتام — البحث مكتمل');
  perform decide_family(f2, true, 'كبير سن بلا عائل ومريض مزمن');
  perform decide_family(f3, true, 'مطلقة تعول طفلين والنفقة متأخرة');
  perform decide_family(f4, true, 'حالة علاج عاجلة');
  update settings set value = to_jsonb(mode) where key = 'approval_mode';
  if mode = 'committee' then
    perform submit_family_for_approval(f5, 'أسرة فقيرة — دخل غير ثابت و٣ أفراد', false);
  end if;

  -- ========================================================
  -- المساعدات
  -- ========================================================
  perform save_aid_plan(f1, 'cash', 1000, 5::smallint, null, 'مساعدة شهرية نقدية', null, current_date);
  perform save_aid_plan(f2, 'medicine', 600, 10::smallint, null, 'علاج السكر والضغط', null, current_date);
  perform save_aid_plan(f3, 'cash', 800, 1::smallint, null, 'لحد ما النفقة تنتظم', null, current_date);
  perform generate_aid_dues(cur);

  select id into due from aid_dues where family_id = f1 and period = cur and deleted_at is null;
  perform deliver_aid(due, me, now() - interval '3 days', 'اتسلّمت لها في البيت', null);
  select id into due from aid_dues where family_id = f2 and period = cur and deleted_at is null;
  perform deliver_aid(due, me, now() - interval '1 day', 'اتصرف نص العلاج والباقي الأسبوع الجاي', 300);
  -- هناء: فات ميعادها ولسه ماتسلّمتش → بتظهر تنبيه في الرئيسية

  perform add_one_off_aid(f4, 'medicine', 3000, null, 'مساهمة في جلسة كيماوي', current_date - 6);
  select id into due from aid_dues where family_id = f4 and deleted_at is null order by due_date desc limit 1;
  perform deliver_aid(due, me, now() - interval '6 days', 'اتدفعت للمعهد مباشرة', null);

  -- ========================================================
  -- المتبرعين والتحصيل
  -- ========================================================
  d_sayed := save_donor('الحاج سيد عبد الرحمن', '01001112233', 'بيدفع أول كل شهر في الجمعية', 1000, 5, 'zakat', cur);
  d_hala  := save_donor('د. هالة عبد العزيز', '01001112244', null, 500, 10, 'sadaqa', cur);
  d_tarek := save_donor('م. طارق الشناوي', '01001112255', 'بيتأخر — ابعتله تذكير', 2000, 1, 'sadaqa', cur);
  d_nile  := save_donor('شركة النيل للمقاولات', '01001112266', 'تعهد سنوي اتفقنا يبدأ الشهر الجاي', 1500, 1, 'sadaqa', nxt);
  d_karim := save_donor('أ. كريم فؤاد', '01001112277', 'كفالة يتيم', 300, 15, 'orphan', cur);
  d_mona  := save_donor('أ. منى السيد', '01001112288', 'بتتبرع في المناسبات', 0, 1, 'sadaqa', null);

  perform record_donation(d_sayed, 1000, 'cash', null, now() - interval '9 days', null, cur, null, null);
  perform record_donation(d_hala, 250, 'instapay', null, now() - interval '4 days', null, cur, null, 'قالت الباقي آخر الشهر');
  perform record_donation(d_karim, 300, 'wallet', null, now() - interval '5 days', null, cur, null, null);
  perform record_donation(d_karim, 300, 'wallet', null, now() - interval '5 days', null, nxt, null, 'دفع الشهر الجاي مقدّم');
  perform record_donation(d_mona, 5000, 'bank', null, now() - interval '7 days', sadaqa, null, null, 'تبرع بمناسبة المولد');
  perform record_donation(null, 2000, 'cash', null, now() - interval '2 days', sadaqa, null, 'فاعل خير — ظرف صندوق الجامع', null);
  -- طارق: ميعاده يوم ١ وماجاش → متأخر

  -- ========================================================
  -- المخزن
  -- ========================================================
  -- لو الصنف موجود بنفس الاسم بنستخدمه بدل ما نكرره
  select id into i_blanket from items where deleted_at is null and ar_norm(name) = ar_norm('بطانية');
  select id into i_carton  from items where deleted_at is null and ar_norm(name) = ar_norm('كرتونة مواد غذائية');
  select id into i_fridge  from items where deleted_at is null and ar_norm(name) = ar_norm('ثلاجة');
  select id into i_chair   from items where deleted_at is null and ar_norm(name) = ar_norm('كرسي متحرك');
  select id into i_bag     from items where deleted_at is null and ar_norm(name) = ar_norm('شنطة مدرسية');
  if i_blanket is null then i_blanket := save_item('بطانية', 'قطعة', 'مفروشات', 150, null, null); end if;
  if i_carton  is null then i_carton  := save_item('كرتونة مواد غذائية', 'كرتونة', 'مواد غذائية', 350, null, null); end if;
  if i_fridge  is null then i_fridge  := save_item('ثلاجة', 'قطعة', 'أجهزة كهربائية', 6000, null, null); end if;
  if i_chair   is null then i_chair   := save_item('كرسي متحرك', 'قطعة', 'أدوية ومستلزمات طبية', 2500, null, null); end if;
  if i_bag     is null then i_bag     := save_item('شنطة مدرسية', 'قطعة', 'مستلزمات مدرسية', 200, null, null); end if;

  perform record_expense(sadaqa, 1500, 'شراء ١٠ بطاطين للشتا', 'محل الأمانة للمفروشات', now() - interval '8 days', null);
  perform stock_in(i_blanket, 10, null, 'شراء من محل الأمانة (مصروف)', null, 1500, null, current_date - 8);
  perform stock_in(i_carton, 30, d_sayed, null, 'كراتين الشهر', null, null, current_date - 9);
  perform stock_in(i_fridge, 1, d_mona, null, 'جديدة بالكرتونة', null, null, current_date - 7);
  perform stock_in(i_chair, 2, null, 'جمعية الأمل للمعاقين', null, null, null, current_date - 10);
  perform stock_in(i_bag, 15, null, 'فاعل خير', 'لبداية الدراسة', null, null, current_date - 20);

  perform stock_out(i_blanket, 2, f1, 'للأولاد', null, current_date - 3);
  perform stock_out(i_blanket, 3, null, 'توزيع الشتا', 'دار رعاية المسنين', current_date - 2);
  perform stock_out(i_carton, 1, f1, 'كرتونة الشهر', null, current_date - 3);
  perform stock_out(i_carton, 1, f2, 'كرتونة الشهر', null, current_date - 1);
  perform stock_out(i_carton, 1, f3, 'كرتونة الشهر', null, current_date - 1);
  perform stock_out(i_chair, 1, f2, 'صعوبة في الحركة', null, current_date - 5);
  perform stock_out(i_bag, 4, f1, 'للأولاد الأربعة', null, current_date - 18);

  -- ========================================================
  -- المهام
  -- ========================================================
  insert into tasks (type, title, details, assignee_id, assigned_by, due_at, priority, status, family_id, created_by)
  values
    ('research', 'بحث ميداني: منى عادل محمد', 'زيارة البيت والتأكد من البلاغ', me, me, current_date + 2, 'high', 'new', f7, me),
    ('distribution', 'تسليم مساعدة الشهر لهناء إبراهيم', 'ميعادها عدّى — تتسلّم في البيت', me, me, current_date - 2, 'high', 'new', f3, me),
    ('follow_up', 'متابعة ديون رضا فتحي', 'نجيب صور إيصالات الأمانة قبل العرض على اللجنة', me, me, current_date + 5, 'normal', 'in_progress', f6, me),
    ('donor_follow_up', 'تذكير م. طارق الشناوي بتعهد الشهر', null, me, me, current_date, 'normal', 'new', null, me),
    ('purchase', 'شراء كراتين الشهر الجاي', 'المخزن فيه ٢٧ كرتونة — محتاجين ٤٠', me, me, current_date + 10, 'low', 'new', null, me);
  update tasks set donor_id = d_tarek where title like 'تذكير م. طارق%';
  insert into tasks (type, title, assignee_id, assigned_by, due_at, priority, status, done_at, done_note, family_id, created_by)
  values ('research', 'بحث ميداني: فاطمة عبد الرحمن', me, me, current_date - 12, 'normal', 'done', now() - interval '12 days', 'تم البحث', f1, me);

  raise notice 'بيانات العرض اتضافت ✓';
end $$;

-- الملخص: المفروض الأرقام دي تظهر في الشاشات
select
  (select count(*) from families where deleted_at is null)                          as "الحالات",
  (select count(*) from families where status = 'approved' and deleted_at is null)  as "معتمدة",
  (select count(*) from donors where deleted_at is null)                            as "المتبرعين",
  (select count(*) from donations where cancelled_reason is null)                   as "إيصالات",
  (select count(*) from items where deleted_at is null)                             as "أصناف المخزن",
  (select count(*) from tasks where deleted_at is null)                             as "المهام";
