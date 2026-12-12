/**
 * Trilingual Localization Module (i18n) for RE.Rinascita.
 * Supports:
 * - Vietnamese ('vi')
 * - English ('en')
 * - Italian ('it')
 *
 * Includes safe fallback chain: currentLang -> 'en' -> 'vi' -> key
 * and automatic browser language detection + localStorage persistence.
 */

const LANG_KEY = 're_rinascita_lang';

export const SUPPORTED_LANGS = Object.freeze([
    { id: 'vi', label: 'VI', name: 'Tiếng Việt' },
    { id: 'en', label: 'EN', name: 'English' },
    { id: 'it', label: 'IT', name: 'Italiano' },
]);

export const DICTIONARY = Object.freeze({
    en: {
        // Loading
        'app.subtitle': 'PIXEL-ART GOD SIMULATOR',
        'loading.step1': 'Shaping continents & oceans...',
        'loading.step2': 'Awakening races & wildlife...',
        'loading.step3': 'Ready! Click Enter World to begin.',
        'loading.enter': '▶ ENTER WORLD',
        'loading.preview': 'World Preview',
        'loading.reroll': '🎲 Random Seed',

        // Save / Export
        'btn.save': '💾 Save',
        'btn.load': '📂 Load',
        'btn.export': '⬇ .json',
        'btn.import': '⬆ Upload',
        'tip.save': 'Save World to LocalStorage',
        'tip.load': 'Load World from LocalStorage',
        'tip.export': 'Download World as .json',
        'tip.import': 'Upload World from .json',

        // Stats
        'stat.year': 'YEAR',
        'stat.pop': 'POP',
        'stat.villages': 'VILLAGES',
        'stat.fires': 'FIRES',
        'stat.fps': 'FPS',
        'stat.zoom': 'Zoom',
        'stat.tile': 'Tile',
        'stat.day': 'Day',
        'stat.night': 'Night',

        // Controls
        'btn.pause': '⏸',
        'btn.grid': 'Grid',
        'btn.zones': 'Zones',
        'btn.fit': 'Fit',
        'btn.newWorld': 'New World',
        'btn.clearAll': 'Clear All',
        'tip.pause': 'Pause / Resume (P)',
        'tip.speed1': 'Normal Speed (1)',
        'tip.speed2': 'Fast Speed (2)',
        'tip.speed5': 'Ultra Speed (3)',
        'tip.grid': 'Toggle Grid (G)',
        'tip.zones': 'Toggle Village Borders',
        'tip.fit': 'Fit Camera (R)',
        'tip.sfxOn': 'Mute SFX (M)',
        'tip.sfxOff': 'Unmute SFX (M)',
        'tip.bgmOn': 'Turn Off Lo-Fi BGM (B)',
        'tip.bgmOff': 'Turn On Lo-Fi BGM (B)',
        'tip.newWorld': 'Generate New World',
        'tip.clearAll': 'Clear All Entities & Reset Ocean',
        'tip.preset': 'World Generation Preset',

        // Presets
        'preset.continents': 'Continents',
        'preset.archipelago': 'Archipelago',
        'preset.pangaea': 'Pangaea',
        'preset.desert': 'Desert World',

        // Tabs
        'tab.terrain': 'Terrain & Biomes',
        'tab.life': 'Civilizations & Life',
        'tab.disasters': 'Forces & Disasters',
        'tab.blessings': 'Nature & Blessings',
        'label.brush': 'BRUSH',

        // Tools
        'tool.inspect': 'Inspect',
        'tool.raise': 'Raise',
        'tool.lower': 'Lower',
        'tool.sand': 'Sand',
        'tool.grass': 'Grass',
        'tool.forest': 'Forest',
        'tool.mountain': 'Mountain',
        'tool.snow': 'Ice/Snow',
        'tool.lava': 'Lava',
        'tool.fire': 'Fire',
        'tool.rain': 'Rain',
        'tool.lightning': 'Lightning',
        'tool.meteor': 'Meteor',
        'tool.earthquake': 'Quake',
        'tool.tnt': 'TNT',
        'tool.acid': 'Acid Rain',
        'tool.plague': 'Plague',
        'tool.heal': 'Heal',
        'tool.eraser': 'Eraser',
        'tool.spawn:human': 'Human',
        'tool.spawn:elf': 'Elf',
        'tool.spawn:dwarf': 'Dwarf',
        'tool.spawn:orc': 'Orc',
        'tool.spawn:sheep': 'Sheep',
        'tool.spawn:wolf': 'Wolf',
        'tool.spawn:demon': 'Demon',
        'tool.spawn:zombie': 'Zombie',
        'tool.spawn:chicken': 'Chicken',
        'tool.spawn:bear': 'Bear',
        'tool.spawn:crab': 'Crab',
        'tool.spawn:skeleton': 'Skeleton',
        'tool.spawn:dragon': 'Dragon',
        'tool.spawn:golem': 'Golem',

        // Biomes
        'biome.deep_water': 'Deep Ocean',
        'biome.shallow_water': 'Shallow Water',
        'biome.sand': 'Sand',
        'biome.grass': 'Grass',
        'biome.forest': 'Forest',
        'biome.mountain': 'Mountain',
        'biome.snow': 'Snow / Ice',
        'biome.lava': 'Lava',
        'biome.ash': 'Ash / Wasteland',

        // Races
        'race.human': 'Human',
        'race.elf': 'Elf',
        'race.dwarf': 'Dwarf',
        'race.orc': 'Orc',
        'race.sheep': 'Sheep',
        'race.wolf': 'Wolf',
        'race.demon': 'Demon',
        'race.zombie': 'Zombie',
        'race.chicken': 'Chicken',
        'race.bear': 'Bear',
        'race.crab': 'Crab',
        'race.skeleton': 'Skeleton',
        'race.dragon': 'Dragon',
        'race.golem': 'Golem',

        // Buildings
        'building.town_hall': 'Town Hall',
        'building.house': 'House',
        'building.farm': 'Farm',
        'building.watchtower': 'Watchtower',
        'building.mine': 'Mine',

        // Entity States
        'state.idle': 'Idle',
        'state.gather': 'Gathering',
        'state.build': 'Building',
        'state.rest': 'Resting',
        'state.defend': 'Fighting',
        'status.infected': 'Infected',
        'status.peace': '☮ Peace',
        'status.war': '⚔ War',

        // Inspector
        'insp.title': '🔍 Inspector',
        'insp.entity': 'ENTITY',
        'insp.village': 'VILLAGE',
        'insp.tile': 'TILE',
        'insp.race': 'Race',
        'insp.age': 'Age',
        'insp.hp': 'HP',
        'insp.kills': 'Kills',
        'insp.status': 'Status',
        'insp.villageLabel': 'Village',
        'insp.wild': 'Wild',
        'insp.inv': 'Inv W/S/F',
        'insp.kingdom': 'Kingdom',
        'insp.pop': 'Pop',
        'insp.resources': 'Wood/Stone',
        'insp.food': 'Food',
        'insp.buildings': 'Buildings',
        'insp.biome': 'Biome',
        'insp.tempElev': 'Temp / Elev',
        'insp.fire': 'Fire',
        'insp.fireYes': 'Burning',
        'insp.fireNo': 'No',
        'insp.building': 'Building',

        // Hints & Toasts
        'hud.hint': 'LMB: Use Tool · RMB/Space+Drag: Pan · Wheel/Pinch: Zoom · WASD: Move · P: Pause · 1-3: Speed · G: Grid · M: SFX · B: Music',
        'toast.newWorld': 'New World Generated!',
        'toast.preset': 'Preset',
        'toast.cleared': 'World Cleared!',
        'toast.saved': 'World Saved!',
        'toast.loaded': 'World Loaded!',
        'toast.exported': 'World Exported (.json)',
        'toast.imported': 'World Imported!',
        'toast.saveFailed': 'Save failed',
        'toast.importFailed': 'Import failed',
        'toast.noSave': 'No saved world found in LocalStorage.',

        // WorldBox Ages, Laws, Traits, Roles & History
        'age.hope': 'Age of Hope',
        'age.sun': 'Age of Sun',
        'age.wonder': 'Age of Wonder',
        'age.chaos': 'Age of Chaos',
        'age.tears': 'Age of Tears',
        'role.leader': 'Leader',
        'role.soldier': 'Soldier',
        'role.worker': 'Worker',
        'role.wild': 'Wild',
        'trait.strong': 'Strong',
        'trait.giant': 'Giant',
        'trait.fast': 'Fast',
        'trait.wise': 'Wise',
        'trait.regen': 'Regen',
        'trait.fireproof': 'Fireproof',
        'trait.veteran': 'Veteran',
        'insp.role': 'Role',
        'insp.level': 'Level',
        'insp.traits': 'Traits',
        'laws.title': '⚙ World Laws & Map',
        'laws.diplomacy': 'Diplomacy (War/Peace)',
        'laws.hunger': 'Hunger & Eating',
        'laws.aging': 'Natural Aging',
        'laws.fireSpread': 'Fire Spread',
        'laws.expansion': 'Kingdom Expansion',
        'laws.plagueSpread': 'Plague Spread',
        'history.title': '📜 World Chronicle',
        'history.empty': 'No historic events yet...',
        'event.village': 'Village founded',
        'event.war': 'War declared',
        'event.peace': 'Peace treaty',
        'event.age': 'New era',
        'tip.laws': 'World Laws & Map Settings',
        'tip.history': 'World History Chronicle',
    },

    vi: {
        // Loading
        'app.subtitle': 'GIẢ LẬP THẦN THÁNH PIXEL ART',
        'loading.step1': 'Đang kiến tạo lục địa & đại dương...',
        'loading.step2': 'Đang đánh thức các chủng tộc & muông thú...',
        'loading.step3': 'Sẵn sàng! Nhấn Vào Thế Giới để bắt đầu.',
        'loading.enter': '▶ VÀO THẾ GIỚI',
        'loading.preview': 'Xem trước thế giới',
        'loading.reroll': '🎲 Đổi hạt giống',

        // Save / Export
        'btn.save': '💾 Lưu',
        'btn.load': '📂 Tải',
        'btn.export': '⬇ .json',
        'btn.import': '⬆ Nhập',
        'tip.save': 'Lưu thế giới vào LocalStorage',
        'tip.load': 'Tải thế giới từ LocalStorage',
        'tip.export': 'Tải xuống file thế giới .json',
        'tip.import': 'Nhập thế giới từ file .json',

        // Stats
        'stat.year': 'NĂM',
        'stat.pop': 'DÂN SỐ',
        'stat.villages': 'LÀNG',
        'stat.fires': 'ĐÁM CHÁY',
        'stat.fps': 'FPS',
        'stat.zoom': 'Thu phóng',
        'stat.tile': 'Ô đất',
        'stat.day': 'Ngày',
        'stat.night': 'Đêm',

        // Controls
        'btn.pause': '⏸',
        'btn.grid': 'Lưới',
        'btn.zones': 'Vùng',
        'btn.fit': 'Vừa khung',
        'btn.newWorld': 'Thế Giới Mới',
        'btn.clearAll': 'Xóa Sạch',
        'tip.pause': 'Tạm dừng / Tiếp tục (P)',
        'tip.speed1': 'Tốc độ 1x (1)',
        'tip.speed2': 'Tốc độ 2x (2)',
        'tip.speed5': 'Tốc độ 5x (3)',
        'tip.grid': 'Bật/Tắt lưới tọa độ (G)',
        'tip.zones': 'Bật/Tắt biên giới làng',
        'tip.fit': 'Đưa camera về toàn cảnh (R)',
        'tip.sfxOn': 'Tắt âm thanh SFX (M)',
        'tip.sfxOff': 'Bật âm thanh SFX (M)',
        'tip.bgmOn': 'Tắt nhạc nền Lo-Fi (B)',
        'tip.bgmOff': 'Bật nhạc nền Lo-Fi (B)',
        'tip.newWorld': 'Tạo thế giới ngẫu nhiên mới',
        'tip.clearAll': 'Xóa mọi sinh vật & đưa về đại dương',
        'tip.preset': 'Kiểu địa hình thế giới',

        // Presets
        'preset.continents': 'Lục Địa',
        'preset.archipelago': 'Quần Đảo',
        'preset.pangaea': 'Siêu Lục Địa',
        'preset.desert': 'Thế Giới Sa Mạc',

        // Tabs
        'tab.terrain': 'Địa Hình & Sinh Cảnh',
        'tab.life': 'Văn Minh & Sinh Vật',
        'tab.disasters': 'Thiên Tai & Hủy Diệt',
        'tab.blessings': 'Tự Nhiên & Ban Phước',
        'label.brush': 'CỌ',

        // Tools
        'tool.inspect': 'Soi xét',
        'tool.raise': 'Nâng đất',
        'tool.lower': 'Hạ đất',
        'tool.sand': 'Cát',
        'tool.grass': 'Cỏ',
        'tool.forest': 'Rừng',
        'tool.mountain': 'Núi',
        'tool.snow': 'Băng/Tuyết',
        'tool.lava': 'Dung nham',
        'tool.fire': 'Lửa',
        'tool.rain': 'Mưa',
        'tool.lightning': 'Sấm sét',
        'tool.meteor': 'Thiên thạch',
        'tool.earthquake': 'Động đất',
        'tool.tnt': 'TNT',
        'tool.acid': 'Mưa axit',
        'tool.plague': 'Dịch bệnh',
        'tool.heal': 'Chữa lành',
        'tool.eraser': 'Tẩy xóa',
        'tool.spawn:human': 'Con người',
        'tool.spawn:elf': 'Tiên tộc',
        'tool.spawn:dwarf': 'Người lùn',
        'tool.spawn:orc': 'Orc',
        'tool.spawn:sheep': 'Cừu',
        'tool.spawn:wolf': 'Sói',
        'tool.spawn:demon': 'Ác quỷ',
        'tool.spawn:zombie': 'Zombie',
        'tool.spawn:chicken': 'Gà',
        'tool.spawn:bear': 'Gấu',
        'tool.spawn:crab': 'Cua',
        'tool.spawn:skeleton': 'Bộ xương',
        'tool.spawn:dragon': 'Rồng',
        'tool.spawn:golem': 'Người đá',

        // Biomes
        'biome.deep_water': 'Biển Sâu',
        'biome.shallow_water': 'Nước Nông',
        'biome.sand': 'Bãi Cát',
        'biome.grass': 'Đồng Cỏ',
        'biome.forest': 'Rừng Rậm',
        'biome.mountain': 'Núi Đá',
        'biome.snow': 'Băng Tuyết',
        'biome.lava': 'Dung Nham',
        'biome.ash': 'Tro Tàn',

        // Races
        'race.human': 'Con người',
        'race.elf': 'Tiên tộc',
        'race.dwarf': 'Người lùn',
        'race.orc': 'Orc',
        'race.sheep': 'Cừu',
        'race.wolf': 'Sói',
        'race.demon': 'Ác quỷ',
        'race.zombie': 'Zombie',
        'race.chicken': 'Gà',
        'race.bear': 'Gấu',
        'race.crab': 'Cua',
        'race.skeleton': 'Bộ xương',
        'race.dragon': 'Rồng',
        'race.golem': 'Người đá',

        // Buildings
        'building.town_hall': 'Tòa Thị Chính',
        'building.house': 'Nhà Dân',
        'building.farm': 'Nông Trại',
        'building.watchtower': 'Tháp Canh',
        'building.mine': 'Mỏ Đá',

        // Entity States
        'state.idle': 'Nhàn rỗi',
        'state.gather': 'Thu thập',
        'state.build': 'Xây dựng',
        'state.rest': 'Nghỉ ngơi',
        'state.defend': 'Chiến đấu',
        'status.infected': 'Nhiễm bệnh',
        'status.peace': '☮ Hòa bình',
        'status.war': '⚔ Chiến tranh',

        // Inspector
        'insp.title': '🔍 Kiểm Tra',
        'insp.entity': 'THỰC THỂ',
        'insp.village': 'LÀNG',
        'insp.tile': 'Ô ĐẤT',
        'insp.race': 'Chủng tộc',
        'insp.age': 'Tuổi',
        'insp.hp': 'Máu',
        'insp.kills': 'Hạ gục',
        'insp.status': 'Trạng thái',
        'insp.villageLabel': 'Làng',
        'insp.wild': 'Hoang dã',
        'insp.inv': 'Túi G/Đ/L',
        'insp.kingdom': 'Vương quốc',
        'insp.pop': 'Dân số',
        'insp.resources': 'Gỗ / Đá',
        'insp.food': 'Lương thực',
        'insp.buildings': 'Công trình',
        'insp.biome': 'Địa hình',
        'insp.tempElev': 'Nhiệt / Cao',
        'insp.fire': 'Cháy',
        'insp.fireYes': 'Đang cháy',
        'insp.fireNo': 'Không',
        'insp.building': 'Công trình',

        // Hints & Toasts
        'hud.hint': 'Chuột trái: Dùng công cụ · Chuột phải/Space+Kéo: Di chuyển · Cuộn: Thu phóng · WASD: Dời góc nhìn · P: Dừng · 1-3: Tốc độ · G: Lưới · M: SFX · B: Nhạc',
        'toast.newWorld': 'Đã tạo thế giới mới!',
        'toast.preset': 'Kiểu bản đồ',
        'toast.cleared': 'Đã xóa sạch thế giới!',
        'toast.saved': 'Đã lưu thế giới!',
        'toast.loaded': 'Đã tải thế giới!',
        'toast.exported': 'Đã xuất file .json!',
        'toast.imported': 'Đã nhập thế giới!',
        'toast.saveFailed': 'Lưu thất bại',
        'toast.importFailed': 'Nhập thất bại',
        'toast.noSave': 'Chưa có bản lưu trong LocalStorage.',

        // WorldBox Ages, Laws, Traits, Roles & History
        'age.hope': 'Kỷ Nguyên Hy Vọng',
        'age.sun': 'Kỷ Nguyên Mặt Trời',
        'age.wonder': 'Kỷ Nguyên Kỳ Diệu',
        'age.chaos': 'Kỷ Nguyên Hỗn Loạn',
        'age.tears': 'Kỷ Nguyên Nước Mắt',
        'role.leader': 'Thủ lĩnh',
        'role.soldier': 'Chiến binh',
        'role.worker': 'Dân thường',
        'role.wild': 'Hoang dã',
        'trait.strong': 'Khỏe mạnh',
        'trait.giant': 'Khổng lồ',
        'trait.fast': 'Nhanh nhẹn',
        'trait.wise': 'Thông thái',
        'trait.regen': 'Hồi phục',
        'trait.fireproof': 'Kháng lửa',
        'trait.veteran': 'Cựu binh',
        'insp.role': 'Vai trò',
        'insp.level': 'Cấp độ',
        'insp.traits': 'Đặc tính',
        'laws.title': '⚙ Luật Thế Giới & Bản Đồ',
        'laws.diplomacy': 'Ngoại giao (Hòa/Chiến)',
        'laws.hunger': 'Đói & Ăn uống',
        'laws.aging': 'Lão hóa tự nhiên',
        'laws.fireSpread': 'Lửa lan rộng',
        'laws.expansion': 'Mở rộng vương quốc',
        'laws.plagueSpread': 'Lây lan dịch bệnh',
        'history.title': '📜 Biên Niên Sử',
        'history.empty': 'Chưa có sự kiện lịch sử nào...',
        'event.village': 'Lập làng mới',
        'event.war': 'Tuyên chiến',
        'event.peace': 'Hòa ước',
        'event.age': 'Kỷ nguyên mới',
        'tip.laws': 'Luật Thế Giới & Bản Đồ',
        'tip.history': 'Biên Niên Sử Thế Giới',
    },

    it: {
        // Loading
        'app.subtitle': 'SIMULATORE DIVINO PIXEL-ART',
        'loading.step1': 'Plasmando continenti e oceani...',
        'loading.step2': 'Risvegliando popoli e fauna...',
        'loading.step3': 'Pronto! Clicca Entra nel Mondo per iniziare.',
        'loading.enter': '▶ ENTRA NEL MONDO',
        'loading.preview': 'Anteprima mondo',
        'loading.reroll': '🎲 Seme casuale',

        // Save / Export
        'btn.save': '💾 Salva',
        'btn.load': '📂 Carica',
        'btn.export': '⬇ .json',
        'btn.import': '⬆ Importa',
        'tip.save': 'Salva il mondo in LocalStorage',
        'tip.load': 'Carica il mondo da LocalStorage',
        'tip.export': 'Scarica il mondo come .json',
        'tip.import': 'Carica un mondo da file .json',

        // Stats
        'stat.year': 'ANNO',
        'stat.pop': 'POP',
        'stat.villages': 'VILLAGGI',
        'stat.fires': 'INCENDI',
        'stat.fps': 'FPS',
        'stat.zoom': 'Zoom',
        'stat.tile': 'Cella',
        'stat.day': 'Giorno',
        'stat.night': 'Notte',

        // Controls
        'btn.pause': '⏸',
        'btn.grid': 'Griglia',
        'btn.zones': 'Confini',
        'btn.fit': 'Adatta',
        'btn.newWorld': 'Nuovo Mondo',
        'btn.clearAll': 'Svuota Tutto',
        'tip.pause': 'Pausa / Riprendi (P)',
        'tip.speed1': 'Velocità normale (1)',
        'tip.speed2': 'Velocità 2x (2)',
        'tip.speed5': 'Velocità 5x (3)',
        'tip.grid': 'Mostra/Nascondi griglia (G)',
        'tip.zones': 'Mostra/Nascondi confini villaggi',
        'tip.fit': 'Adatta visuale al mondo (R)',
        'tip.sfxOn': 'Silenzia SFX (M)',
        'tip.sfxOff': 'Attiva SFX (M)',
        'tip.bgmOn': 'Spegni musica Lo-Fi (B)',
        'tip.bgmOff': 'Attiva musica Lo-Fi (B)',
        'tip.newWorld': 'Genera un nuovo mondo',
        'tip.clearAll': 'Rimuovi tutte le entità e ripristina l’oceano',
        'tip.preset': 'Modello di generazione del mondo',

        // Presets
        'preset.continents': 'Continenti',
        'preset.archipelago': 'Arcipelago',
        'preset.pangaea': 'Pangea',
        'preset.desert': 'Mondo Desertico',

        // Tabs
        'tab.terrain': 'Terreni e Biomi',
        'tab.life': 'Civiltà e Vita',
        'tab.disasters': 'Forze e Disastri',
        'tab.blessings': 'Natura e Benedizioni',
        'label.brush': 'PENN.',

        // Tools
        'tool.inspect': 'Ispeziona',
        'tool.raise': 'Alza',
        'tool.lower': 'Abbassa',
        'tool.sand': 'Sabbia',
        'tool.grass': 'Erba',
        'tool.forest': 'Foresta',
        'tool.mountain': 'Montagna',
        'tool.snow': 'Ghiaccio/Neve',
        'tool.lava': 'Lava',
        'tool.fire': 'Fuoco',
        'tool.rain': 'Pioggia',
        'tool.lightning': 'Fulmine',
        'tool.meteor': 'Meteora',
        'tool.earthquake': 'Terremoto',
        'tool.tnt': 'TNT',
        'tool.acid': 'Pioggia acida',
        'tool.plague': 'Peste',
        'tool.heal': 'Guarigione',
        'tool.eraser': 'Gomma',
        'tool.spawn:human': 'Umano',
        'tool.spawn:elf': 'Elfo',
        'tool.spawn:dwarf': 'Nano',
        'tool.spawn:orc': 'Orco',
        'tool.spawn:sheep': 'Pecora',
        'tool.spawn:wolf': 'Lupo',
        'tool.spawn:demon': 'Demone',
        'tool.spawn:zombie': 'Zombi',
        'tool.spawn:chicken': 'Pollo',
        'tool.spawn:bear': 'Orso',
        'tool.spawn:crab': 'Granchio',
        'tool.spawn:skeleton': 'Scheletro',
        'tool.spawn:dragon': 'Drago',
        'tool.spawn:golem': 'Golem',

        // Biomes
        'biome.deep_water': 'Oceano Profondo',
        'biome.shallow_water': 'Acqua Bassa',
        'biome.sand': 'Sabbia',
        'biome.grass': 'Prateria',
        'biome.forest': 'Foresta',
        'biome.mountain': 'Montagna',
        'biome.snow': 'Neve / Ghiaccio',
        'biome.lava': 'Lava',
        'biome.ash': 'Cenere / Landa',

        // Races
        'race.human': 'Umano',
        'race.elf': 'Elfo',
        'race.dwarf': 'Nano',
        'race.orc': 'Orco',
        'race.sheep': 'Pecora',
        'race.wolf': 'Lupo',
        'race.demon': 'Demone',
        'race.zombie': 'Zombi',
        'race.chicken': 'Pollo',
        'race.bear': 'Orso',
        'race.crab': 'Granchio',
        'race.skeleton': 'Scheletro',
        'race.dragon': 'Drago',
        'race.golem': 'Golem',

        // Buildings
        'building.town_hall': 'Municipio',
        'building.house': 'Casa',
        'building.farm': 'Fattoria',
        'building.watchtower': 'Torre di guardia',
        'building.mine': 'Miniera',

        // Entity States
        'state.idle': 'In attesa',
        'state.gather': 'Raccolta',
        'state.build': 'Costruzione',
        'state.rest': 'Riposo',
        'state.defend': 'In lotta',
        'status.infected': 'Infetto',
        'status.peace': '☮ Pace',
        'status.war': '⚔ Guerra',

        // Inspector
        'insp.title': '🔍 Ispettore',
        'insp.entity': 'ENTITÀ',
        'insp.village': 'VILLAGGIO',
        'insp.tile': 'CELLA',
        'insp.race': 'Razza',
        'insp.age': 'Età',
        'insp.hp': 'PV',
        'insp.kills': 'Uccisioni',
        'insp.status': 'Stato',
        'insp.villageLabel': 'Villaggio',
        'insp.wild': 'Selvaggio',
        'insp.inv': 'Inv L/P/C',
        'insp.kingdom': 'Regno',
        'insp.pop': 'Pop',
        'insp.resources': 'Legno/Pietra',
        'insp.food': 'Cibo',
        'insp.buildings': 'Edifici',
        'insp.biome': 'Bioma',
        'insp.tempElev': 'Temp / Alt.',
        'insp.fire': 'Fuoco',
        'insp.fireYes': 'In fiamme',
        'insp.fireNo': 'No',
        'insp.building': 'Edificio',

        // Hints & Toasts
        'hud.hint': 'Tasto sx: Strumento · Tasto dx/Spazio+Trascina: Sposta · Rotella: Zoom · WASD: Muovi · P: Pausa · 1-3: Vel. · G: Griglia · M: SFX · B: Musica',
        'toast.newWorld': 'Nuovo mondo generato!',
        'toast.preset': 'Modello',
        'toast.cleared': 'Mondo azzerato!',
        'toast.saved': 'Mondo salvato!',
        'toast.loaded': 'Mondo caricato!',
        'toast.exported': 'Mondo esportato (.json)',
        'toast.imported': 'Mondo importato!',
        'toast.saveFailed': 'Salvataggio fallito',
        'toast.importFailed': 'Importazione fallita',
        'toast.noSave': 'Nessun salvataggio trovato in LocalStorage.',

        // WorldBox Ages, Laws, Traits, Roles & History
        'age.hope': 'Era della Speranza',
        'age.sun': 'Era del Sole',
        'age.wonder': 'Era delle Meraviglie',
        'age.chaos': 'Era del Caos',
        'age.tears': 'Era delle Lacrime',
        'role.leader': 'Leader',
        'role.soldier': 'Soldato',
        'role.worker': 'Lavoratore',
        'role.wild': 'Selvaggio',
        'trait.strong': 'Forte',
        'trait.giant': 'Gigante',
        'trait.fast': 'Veloce',
        'trait.wise': 'Saggio',
        'trait.regen': 'Rigenerazione',
        'trait.fireproof': 'Ignifugo',
        'trait.veteran': 'Veterano',
        'insp.role': 'Ruolo',
        'insp.level': 'Livello',
        'insp.traits': 'Tratti',
        'laws.title': '⚙ Leggi del Mondo & Mappa',
        'laws.diplomacy': 'Diplomazia (Guerra/Pace)',
        'laws.hunger': 'Fame e Cibo',
        'laws.aging': 'Invecchiamento naturale',
        'laws.fireSpread': 'Propagazione fuoco',
        'laws.expansion': 'Espansione regni',
        'laws.plagueSpread': 'Diffusione peste',
        'history.title': '📜 Cronaca del Mondo',
        'history.empty': 'Nessun evento storico...',
        'event.village': 'Villaggio fondato',
        'event.war': 'Guerra dichiarata',
        'event.peace': 'Trattato di pace',
        'event.age': 'Nuova era',
        'tip.laws': 'Leggi del Mondo e Mappa',
        'tip.history': 'Cronaca del Mondo',
    },
});

export class I18n {
    constructor() {
        this.lang = this._detectInitialLang();
    }

    _detectInitialLang() {
        try {
            const saved = localStorage.getItem(LANG_KEY);
            if (saved && DICTIONARY[saved]) return saved;
        } catch {
            // ignore
        }
        const nav = (typeof navigator !== 'undefined' && (navigator.language || navigator.userLanguage || 'en')).toLowerCase();
        if (nav.startsWith('vi')) return 'vi';
        if (nav.startsWith('it')) return 'it';
        return 'en';
    }

    setLang(lang) {
        if (!DICTIONARY[lang]) return false;
        this.lang = lang;
        try {
            localStorage.setItem(LANG_KEY, lang);
        } catch {
            // ignore
        }
        return true;
    }

    t(key) {
        return (
            DICTIONARY[this.lang]?.[key] ??
            DICTIONARY.en[key] ??
            DICTIONARY.vi[key] ??
            key
        );
    }
}
