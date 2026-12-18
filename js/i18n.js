// 화면 글 번역: [한국어, English, 日本語, 中文, Français, Español, Deutsch]. 빈 칸은 영어로 대신한다.
export const LANGS = [
  ['ko', '한국어'], ['en', 'English'], ['ja', '日本語'], ['zh', '中文'], ['fr', 'Français'], ['es', 'Español'], ['de', 'Deutsch'],
];
const ORDER = LANGS.map((l) => l[0]);

const D = {
  'app.sub': ['실제 지형·건물 3D 지도', 'Real terrain & buildings in 3D', '実際の地形と建物を3Dで', '真实地形与建筑3D地图', 'Relief et bâtiments réels en 3D', 'Terreno y edificios reales en 3D', 'Echtes Gelände und Gebäude in 3D'],
  'search.ph': ['지역·장소·주소 검색 (예: 강남역, 서울시청)', 'Search place or address', '場所・住所を検索', '搜索地点或地址', 'Rechercher un lieu ou une adresse', 'Buscar lugar o dirección', 'Ort oder Adresse suchen'],
  'search.btn': ['검색', 'Search', '検索', '搜索', 'Chercher', 'Buscar', 'Suchen'],
  'search.searching': ['검색 중…', 'Searching…', '検索中…', '搜索中…', 'Recherche…', 'Buscando…', 'Suche…'],
  'search.none': ['결과가 없습니다', 'No results', '結果がありません', '没有结果', 'Aucun résultat', 'Sin resultados', 'Keine Ergebnisse'],
  'locate.title': ['내 현재 위치로 이동', 'Go to my location', '現在地へ移動', '前往我的位置', 'Aller à ma position', 'Ir a mi ubicación', 'Zu meinem Standort'],
  'area': ['영역 크기', 'Area size', '範囲', '区域大小', 'Taille de zone', 'Tamaño del área', 'Bereichsgröße'],
  'exag': ['지형 과장', 'Terrain exaggeration', '地形の誇張', '地形夸张', 'Exagération du relief', 'Exageración del terreno', 'Geländeüberhöhung'],
  'generate': ['↻ 이 위치로 다시 생성', '↻ Rebuild here', '↻ ここで再生成', '↻ 在此重新生成', '↻ Reconstruire ici', '↻ Regenerar aquí', '↻ Hier neu erzeugen'],
  'ground': ['지면', 'Ground', '地面', '地面', 'Sol', 'Suelo', 'Boden'],
  'ground.photo': ['위성지도', 'Satellite', '衛星写真', '卫星图', 'Satellite', 'Satélite', 'Satellit'],
  'ground.dark': ['일반지도 (다크)', 'Map (dark)', '地図(ダーク)', '地图(深色)', 'Carte (sombre)', 'Mapa (oscuro)', 'Karte (dunkel)'],
  'ground.map': ['일반지도 (라이트)', 'Map (light)', '地図(ライト)', '地图(浅色)', 'Carte (claire)', 'Mapa (claro)', 'Karte (hell)'],
  'mapsrc': ['지도 출처', 'Map source', '地図の出典', '地图来源', 'Source de carte', 'Fuente del mapa', 'Kartenquelle'],
  'mapsrc.open': ['공개 지도 (OSM·Esri)', 'Open maps (OSM, Esri)', 'オープン地図 (OSM・Esri)', '开放地图 (OSM、Esri)', 'Cartes ouvertes (OSM, Esri)', 'Mapas abiertos (OSM, Esri)', 'Offene Karten (OSM, Esri)'],
  'mapsrc.naver': ['네이버 지도', 'NAVER Map', 'NAVER 地図', 'NAVER 地图', 'Carte NAVER', 'Mapa NAVER', 'NAVER-Karte'],
  'mapsrc.vworld': ['브이월드', 'V-World (Korea)', 'V-World (韓国)', 'V-World (韩国)', 'V-World (Corée)', 'V-World (Corea)', 'V-World (Korea)'],
  'labels.show': ['지도 글자 표시', 'Show map labels', '地図の文字を表示', '显示地图文字', 'Afficher les libellés', 'Mostrar etiquetas', 'Kartenbeschriftung'],
  'labels.lang': ['지도 글자 언어', 'Label language', '地図の文字の言語', '地图文字语言', 'Langue des libellés', 'Idioma de etiquetas', 'Beschriftungssprache'],
  'lang.local': ['현지어', 'Local', '現地語', '当地语言', 'Locale', 'Local', 'Lokal'],
  'buildings.show': ['건물 시설물 표시', 'Buildings', '建物の表示', '建筑显示', 'Bâtiments', 'Edificios', 'Gebäude'],
  'bmode.3d': ['3D 입체', '3D', '3D 立体', '3D 立体', '3D', '3D', '3D'],
  'bmode.2d': ['2D 지도책', '2D atlas', '2D 地図帳', '2D 地图册', '2D atlas', '2D atlas', '2D Atlas'],
  'bmode.off': ['끄기', 'Off', 'オフ', '关闭', 'Masqués', 'Ocultos', 'Aus'],
  'memo.show': ['핀 메모 표시', 'Show pin memos', 'ピンメモを表示', '显示图钉备忘', 'Afficher les notes', 'Mostrar notas', 'Notizen anzeigen'],
  'mark.numbers': ['건물 색 번호 표시', 'Show colored building numbers', '色付き建物の番号', '显示着色建筑编号', 'Numéros des bâtiments colorés', 'Números de edificios coloreados', 'Nummern gefärbter Gebäude'],
  'usage.show': ['건물 용도 표시', 'Building use', '建物用途を表示', '建筑用途', 'Usage des bâtiments', 'Uso de edificios', 'Gebäudenutzung'],
  'usage.all': ['전체 선택', 'All', 'すべて選択', '全选', 'Tout', 'Todo', 'Alle'],
  'usage.none': ['전체 해제', 'None', 'すべて解除', '全不选', 'Aucun', 'Ninguno', 'Keine'],
  'usage.fold': ['목록 접기', 'Collapse', '折りたたむ', '收起', 'Réduire', 'Contraer', 'Einklappen'],
  'usage.unfold': ['목록 펼치기', 'Expand', '展開', '展开', 'Développer', 'Expandir', 'Ausklappen'],
  'tour.show': ['관광 정보 표시', 'Tourist info', '観光情報を表示', '旅游信息', 'Infos touristiques', 'Información turística', 'Tourismus-Infos'],
  'store.show': ['상가 정보 표시', 'Shops', '店舗情報を表示', '商铺信息', 'Commerces', 'Comercios', 'Geschäfte'],
  'med.show': ['의료 정보 표시', 'Medical', '医療情報を表示', '医疗信息', 'Santé', 'Salud', 'Medizin'],
  'bus.show': ['교통 정보 표시 (버스)', 'Transit (bus stops)', '交通情報 (バス)', '交通信息 (公交)', 'Transports (bus)', 'Transporte (autobús)', 'Verkehr (Bus)'],
  'subway.show': ['지하철 역·노선 표시', 'Subway stations & lines', '地下鉄の駅・路線', '地铁站·线路', 'Métro : stations et lignes', 'Metro: estaciones y líneas', 'U-Bahn: Stationen & Linien'],
  'sun.title': ['태양 · 그림자', 'Sun & shadows', '太陽・影', '太阳与阴影', 'Soleil et ombres', 'Sol y sombras', 'Sonne & Schatten'],
  'sun.shadows': ['그림자', 'Shadows', '影', '阴影', 'Ombres', 'Sombras', 'Schatten'],
  'sun.date': ['날짜', 'Date', '日付', '日期', 'Date', 'Fecha', 'Datum'],
  'sun.time': ['시각', 'Time', '時刻', '时间', 'Heure', 'Hora', 'Uhrzeit'],
  'sun.winter': ['동지', 'Winter', '冬至', '冬至', 'Hiver', 'Invierno', 'Winter'],
  'sun.equinox': ['춘분', 'Equinox', '春分', '春分', 'Équinoxe', 'Equinoccio', 'Tagundnacht'],
  'sun.summer': ['하지', 'Summer', '夏至', '夏至', 'Été', 'Verano', 'Sommer'],
  'sun.today': ['오늘', 'Today', '今日', '今天', "Aujourd'hui", 'Hoy', 'Heute'],
  'sun.play': ['하루 재생', 'Play day', '一日を再生', '播放一天', 'Jouer la journée', 'Reproducir día', 'Tag abspielen'],
  'sun.stop': ['멈춤', 'Stop', '停止', '停止', 'Arrêt', 'Detener', 'Stopp'],
  'sun.rise': ['해 뜸', 'Sunrise', '日の出', '日出', 'Lever', 'Amanecer', 'Aufgang'],
  'sun.set': ['해 짐', 'Sunset', '日の入り', '日落', 'Coucher', 'Atardecer', 'Untergang'],
  'sun.manual': ['각도 직접 맞추기', 'Set angles manually', '角度を手動で設定', '手动设置角度', 'Angles manuels', 'Ángulos manuales', 'Winkel manuell'],
  'sun.elev': ['태양 고도', 'Sun elevation', '太陽高度', '太阳高度', 'Hauteur du soleil', 'Elevación solar', 'Sonnenhöhe'],
  'sun.az': ['태양 방위', 'Sun azimuth', '太陽方位', '太阳方位', 'Azimut', 'Azimut', 'Azimut'],
  'view.title': ['시점 · 저장', 'View & save', '視点・保存', '视角与保存', 'Vue et export', 'Vista y guardar', 'Ansicht & Speichern'],
  'view.3d': ['3D 시점', '3D view', '3D視点', '3D视角', 'Vue 3D', 'Vista 3D', '3D-Ansicht'],
  'view.2d': ['2D', '2D', '2D', '2D', '2D', '2D', '2D'],
  'view.fit': ['폭 맞춤', 'Fit width', '幅に合わせる', '适应宽度', 'Ajuster', 'Ajustar ancho', 'Breite anpassen'],
  'fullscreen': ['전체화면', 'Fullscreen', '全画面', '全屏', 'Plein écran', 'Pantalla completa', 'Vollbild'],
  'save.glb': ['GLB 저장', 'Save GLB', 'GLB保存', '保存GLB', 'Exporter GLB', 'Guardar GLB', 'GLB speichern'],
  'save.pdf': ['PDF 저장', 'Save PDF', 'PDF保存', '保存PDF', 'Exporter PDF', 'Guardar PDF', 'PDF speichern'],
  'share': ['링크 복사', 'Copy link', 'リンクをコピー', '复制链接', 'Copier le lien', 'Copiar enlace', 'Link kopieren'],
  'share.done': ['지금 보는 위치·시점·칠한 건물이 열리는 링크를 복사했습니다.', 'Link to this view copied.', 'この視点のリンクをコピーしました。', '已复制当前视图的链接。', 'Lien copié.', 'Enlace copiado.', 'Link kopiert.'],
  'status.preparing': ['준비 중…', 'Preparing…', '準備中…', '准备中…', 'Préparation…', 'Preparando…', 'Vorbereitung…'],
  'st.terrain': ['지형 높이를 받는 중…', 'Loading terrain…', '地形を読み込み中…', '加载地形…', 'Chargement du relief…', 'Cargando terreno…', 'Gelände wird geladen…'],
  'st.ground': ['지면 지도를 그리는 중…', 'Drawing the ground map…', '地面の地図を描画中…', '绘制地面地图…', 'Dessin de la carte…', 'Dibujando el mapa…', 'Karte wird gezeichnet…'],
  'st.buildings': ['건물을 세우는 중…', 'Raising buildings…', '建物を作成中…', '生成建筑…', 'Construction des bâtiments…', 'Levantando edificios…', 'Gebäude werden erzeugt…'],
  'st.done': ['완료 · 건물 {n}동', 'Done · {n} buildings', '完了 · 建物 {n}棟', '完成 · {n} 栋建筑', 'Terminé · {n} bâtiments', 'Listo · {n} edificios', 'Fertig · {n} Gebäude'],
  'stats.title': ['모델 정보', 'Model info', 'モデル情報', '模型信息', 'Infos du modèle', 'Información del modelo', 'Modellinfo'],
  'help.open': ['사용법', 'Guide', '使い方', '使用方法', 'Guide', 'Guía', 'Anleitung'],
  'help.title': ['조작법 한눈에 보기', 'Controls at a glance', '操作方法', '操作一览', 'Commandes', 'Controles', 'Bedienung'],
  'ver.open': ['버전 안내', 'Versions', 'バージョン', '版本', 'Versions', 'Versiones', 'Versionen'],
  'cheer.open': ['개선 의견 보내기', 'Send feedback', 'ご意見を送る', '发送反馈', 'Envoyer un avis', 'Enviar opinión', 'Feedback senden'],
  'cheer.intro': ['불편한 점이나 바라는 기능을 자유롭게 적어 주세요. 이름·연락처는 받지 않으며 답장은 드리지 못합니다.', 'Tell us what to improve. No name or contact is collected, and we cannot reply.', '改善点をお書きください。氏名・連絡先は受け取らず、返信はできません。', '请写下改进建议。不收集姓名或联系方式，也无法回复。', 'Dites-nous quoi améliorer. Aucune donnée personnelle, pas de réponse.', 'Cuéntenos qué mejorar. No recogemos datos personales ni respondemos.', 'Was sollen wir verbessern? Keine persönlichen Daten, keine Antwort.'],
  'cheer.ph': ['개선했으면 하는 점이나 바라는 기능 (최대 500자)', 'Your suggestion (max 500 characters)', 'ご意見 (最大500字)', '您的建议 (最多500字)', 'Votre suggestion (500 car. max)', 'Su sugerencia (máx. 500)', 'Ihr Vorschlag (max. 500 Zeichen)'],
  'cheer.send': ['의견 보내기', 'Send', '送信', '发送', 'Envoyer', 'Enviar', 'Senden'],
  'cheer.ok': ['보내 주셔서 고맙습니다!', 'Thank you!', 'ありがとうございます!', '谢谢！', 'Merci !', '¡Gracias!', 'Danke!'],
  'visitors': ['방문자 {n}명', '{n} visitors', '訪問者 {n}人', '访客 {n}', '{n} visiteurs', '{n} visitantes', '{n} Besucher'],
  'assist.title': ['에셋 어시스턴트', 'Asset assistant', 'アセットアシスタント', '资产助手', 'Assistant d’objets', 'Asistente de objetos', 'Objekt-Assistent'],
  'assist.fold': ['에셋 어시스턴트 접기 (지도 넓게 보기)', 'Collapse assistant', 'アシスタントを折りたたむ', '收起助手', 'Replier l’assistant', 'Contraer asistente', 'Assistent einklappen'],
  'assist.unfold': ['에셋 어시스턴트 펼치기', 'Open assistant', 'アシスタントを開く', '展开助手', 'Ouvrir l’assistant', 'Abrir asistente', 'Assistent öffnen'],
  'assist.clear': ['새 대화', 'New chat', '新しい会話', '新对话', 'Nouvelle discussion', 'Nuevo chat', 'Neuer Chat'],
  'assets.placed': ['배치된 에셋', 'Placed assets', '配置したアセット', '已放置资产', 'Objets placés', 'Objetos colocados', 'Platzierte Objekte'],
  'assets.export': ['JSON 내보내기', 'Export JSON', 'JSON書き出し', '导出JSON', 'Exporter JSON', 'Exportar JSON', 'JSON exportieren'],
  'assets.import': ['JSON 불러오기', 'Import JSON', 'JSON読み込み', '导入JSON', 'Importer JSON', 'Importar JSON', 'JSON importieren'],
  'assets.clear': ['모두 삭제', 'Delete all', 'すべて削除', '全部删除', 'Tout supprimer', 'Borrar todo', 'Alle löschen'],
  'ai.settings': ['AI 설정 (선택)', 'AI settings (optional)', 'AI設定 (任意)', 'AI设置 (可选)', 'Réglages IA (facultatif)', 'Ajustes de IA (opcional)', 'KI-Einstellungen (optional)'],
  'ai.enable': ['Claude로 해석하기', 'Use Claude', 'Claudeで解釈', '使用Claude', 'Utiliser Claude', 'Usar Claude', 'Claude verwenden'],
  'ai.model': ['모델', 'Model', 'モデル', '模型', 'Modèle', 'Modelo', 'Modell'],
  'ai.forget': ['키 지우기', 'Forget key', 'キーを消去', '删除密钥', 'Oublier la clé', 'Olvidar clave', 'Schlüssel löschen'],
  'chat.ph': ['예: 가장 높은 건물 3개 파랗게 칠해줘 (Enter 보내기)', 'e.g. "add 5 trees here" (Enter to send)', '例: ここに木を5本 (Enterで送信)', '例如: 在这里种5棵树 (回车发送)', 'ex. « add 5 trees » (Entrée)', 'p. ej. «add 5 trees» (Intro)', 'z. B. „add 5 trees“ (Enter)'],
  'chat.send': ['보내기', 'Send', '送信', '发送', 'Envoyer', 'Enviar', 'Senden'],
  'target.hint': ['클릭: 위치·건물 정보 · 두 번 클릭: 핀 메모 · 오른쪽 클릭: 메뉴', 'Click: info · Double-click: memo · Right-click: menu', 'クリック: 情報 · ダブルクリック: メモ · 右クリック: メニュー', '单击: 信息 · 双击: 备忘 · 右键: 菜单', 'Clic : infos · Double-clic : note · Clic droit : menu', 'Clic: info · Doble clic: nota · Clic derecho: menú', 'Klick: Info · Doppelklick: Notiz · Rechtsklick: Menü'],
  'loc.title': ['선택한 위치', 'Selected place', '選択した場所', '所选位置', 'Lieu choisi', 'Lugar seleccionado', 'Gewählter Ort'],
  'loc.latlon': ['위도·경도', 'Lat, lon', '緯度・経度', '纬度·经度', 'Lat., long.', 'Lat., lon.', 'Breite, Länge'],
  'loc.elev': ['해발 고도', 'Elevation', '標高', '海拔', 'Altitude', 'Altitud', 'Höhe ü. M.'],
  'loc.address': ['주소', 'Address', '住所', '地址', 'Adresse', 'Dirección', 'Adresse'],
  'loc.building': ['건물', 'Building', '建物', '建筑', 'Bâtiment', 'Edificio', 'Gebäude'],
  'loc.use': ['용도', 'Use', '用途', '用途', 'Usage', 'Uso', 'Nutzung'],
  'loc.height': ['높이', 'Height', '高さ', '高度', 'Hauteur', 'Altura', 'Höhe'],
  'loc.floors': ['층수', 'Floors', '階数', '层数', 'Étages', 'Plantas', 'Geschosse'],
  'loc.approved': ['사용승인', 'Approved', '使用承認', '使用批准', 'Achèvement', 'Aprobación', 'Abnahme'],
  'loc.facilities': ['건물 안 시설', 'Inside this building', '建物内の施設', '建筑内设施', 'Dans ce bâtiment', 'Dentro del edificio', 'Im Gebäude'],
  'loc.nearby': ['주변 위키백과', 'Nearby on Wikipedia', '周辺のウィキペディア', '附近维基百科', 'Wikipédia à proximité', 'Wikipedia cercana', 'Wikipedia in der Nähe'],
  'loc.loading': ['불러오는 중…', 'Loading…', '読み込み中…', '加载中…', 'Chargement…', 'Cargando…', 'Laden…'],
  'loc.fromHere': ['여기서 출발', 'Start here', 'ここから出発', '从这里出发', 'Partir d’ici', 'Salir de aquí', 'Start hier'],
  'loc.toHere': ['여기로 도착', 'Go here', 'ここへ到着', '到这里', 'Aller ici', 'Ir aquí', 'Ziel hier'],
  'loc.regen': ['여기를 중심으로 다시 생성', 'Rebuild centered here', 'ここを中心に再生成', '以此为中心重新生成', 'Reconstruire centré ici', 'Regenerar centrado aquí', 'Hier zentriert neu erzeugen'],
  'loc.memo': ['핀 메모 꽂기', 'Add pin memo', 'ピンメモを置く', '添加图钉备忘', 'Ajouter une note', 'Añadir nota', 'Notiz setzen'],
  'loc.street': ['거리 사진 보기 ↗', 'Street view ↗', 'ストリートビュー ↗', '街景 ↗', 'Vue de rue ↗', 'Vista de calle ↗', 'Straßenansicht ↗'],
  'route.title': ['길찾기', 'Directions', '経路検索', '路线', 'Itinéraire', 'Ruta', 'Route'],
  'route.drive': ['자동차', 'Car', '車', '驾车', 'Voiture', 'Coche', 'Auto'],
  'route.walk': ['도보', 'Walk', '徒歩', '步行', 'À pied', 'A pie', 'Zu Fuß'],
  'route.start': ['출발', 'Start', '出発', '起点', 'Départ', 'Salida', 'Start'],
  'route.goal': ['도착', 'Goal', '到着', '终点', 'Arrivée', 'Llegada', 'Ziel'],
  'route.pick': ['지도에서 선택', 'Pick on map', '地図で選択', '在地图上选择', 'Choisir', 'Elegir', 'Auf Karte wählen'],
  'route.picking': ['지도를 누르세요', 'Click the map', '地図をクリック', '点击地图', 'Cliquez la carte', 'Haga clic en el mapa', 'Karte anklicken'],
  'route.clear': ['지우기', 'Clear', '消去', '清除', 'Effacer', 'Borrar', 'Löschen'],
  'route.swap': ['출발·도착 바꾸기', 'Swap', '出発と到着を入れ替え', '交换起终点', 'Inverser', 'Intercambiar', 'Tauschen'],
  'route.hint': ['A·B는 끌어서 옮길 수 있습니다. 선을 오른쪽 클릭하면 색·두께를 바꿉니다.', 'Drag A and B to move them. Right-click the line for color and width.', 'A・Bはドラッグで移動。線を右クリックで色・太さ。', '拖动A、B可移动。右键单击路线可改颜色和粗细。', 'Faites glisser A et B. Clic droit sur la ligne : couleur.', 'Arrastre A y B. Clic derecho en la línea: color.', 'A und B ziehen. Rechtsklick auf Linie: Farbe.'],
  'route.unset': ['(지정 안 됨)', '(not set)', '(未指定)', '(未设置)', '(non défini)', '(sin definir)', '(nicht gesetzt)'],
  'route.lineColor': ['경로선 색', 'Line color', '線の色', '线条颜色', 'Couleur', 'Color', 'Linienfarbe'],
  'route.lineWidth': ['경로선 두께', 'Line width', '線の太さ', '线条粗细', 'Épaisseur', 'Grosor', 'Linienbreite'],
  'paint.title': ['건물 색', 'Building colors', '建物の色', '建筑颜色', 'Couleurs', 'Colores', 'Gebäudefarben'],
  'paint.clearAll': ['칠한 건물 색 모두 지우기', 'Clear all colors', 'すべての色を消す', '清除所有颜色', 'Effacer les couleurs', 'Borrar colores', 'Alle Farben löschen'],
  'paint.original': ['원래 색', 'Original', '元の色', '原色', 'Origine', 'Original', 'Original'],
  'multi.start': ['여러 건물 고르기', 'Select multiple', '複数選択', '多选建筑', 'Sélection multiple', 'Selección múltiple', 'Mehrfachauswahl'],
  'photo.title': ['관광 사진', 'Travel photos', '観光写真', '旅游照片', 'Photos touristiques', 'Fotos turísticas', 'Reisefotos'],
  'close': ['닫기', 'Close', '閉じる', '关闭', 'Fermer', 'Cerrar', 'Schließen'],
  'menu': ['메뉴', 'Menu', 'メニュー', '菜单', 'Menu', 'Menú', 'Menü'],
  'data.title': ['데이터 출처', 'Data sources', 'データの出典', '数据来源', 'Sources', 'Fuentes', 'Datenquellen'],
};

let lang = 'ko';
export const getLang = () => lang;

export function t(key, vars) {
  const row = D[key];
  let s = row ? row[ORDER.indexOf(lang)] || row[1] || row[0] : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** data-i18n="key" (글자), data-i18n-attr="title:key;placeholder:key" (속성) */
export function applyI18n(root = document) {
  document.documentElement.lang = lang;
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-attr]'))
    for (const pair of el.dataset.i18nAttr.split(';')) {
      const [attr, key] = pair.split(':');
      if (attr && key) el.setAttribute(attr, t(key));
    }
}

export function initLang() {
  const q = new URLSearchParams(location.search).get('lang');
  const saved = localStorage.getItem('rea3d.lang');
  const nav = (navigator.language || 'ko').slice(0, 2);
  lang = [q, saved, nav].find((l) => ORDER.includes(l)) || 'en';
  return lang;
}
export function setLang(l) {
  if (!ORDER.includes(l)) return;
  lang = l;
  localStorage.setItem('rea3d.lang', l);
  applyI18n();
}
