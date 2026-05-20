/**
 * CadenceBeat V2 - 步频卡点音频生成器核心业务逻辑
 * 支持批量上传、列表上移下移管理、单曲波形预览、链式批量导出以及多音频首尾离线拼接合并
 */

document.addEventListener('DOMContentLoaded', () => {
    // --- DOM 节点获取 ---
    const dropzone = document.getElementById('dropzone');
    const fileInput = document.getElementById('fileInput');
    
    // V2 歌曲列表
    const songsListContainer = document.getElementById('songsListContainer');
    const songsList = document.getElementById('songsList');
    const songsCount = document.getElementById('songsCount');
    const selectedSongsCount = document.getElementById('selectedSongsCount');
    const selectAllCheckbox = document.getElementById('selectAllCheckbox');
    const clearAllBtn = document.getElementById('clearAllBtn');

    const controlsCard = document.getElementById('controlsCard');
    const bpmSlider = document.getElementById('bpmSlider');
    const bpmValue = document.getElementById('bpmValue');
    

    const volumeSlider = document.getElementById('volumeSlider');
    const volumeValue = document.getElementById('volumeValue');
    const segmentBtns = document.querySelectorAll('.segment-btn');

    const playerCard = document.getElementById('playerCard');
    const playBtn = document.getElementById('playBtn');
    const playIcon = document.getElementById('playIcon');
    const pauseIcon = document.getElementById('pauseIcon');
    const playerTime = document.getElementById('playerTime');
    const previewStatusText = document.getElementById('previewStatusText');

    const waveformCard = document.getElementById('waveformCard');
    const waveformCanvas = document.getElementById('waveformCanvas');
    const canvasCtx = waveformCanvas.getContext('2d');
    const waveformTime = document.getElementById('waveformTime');
    const waveformTitleText = document.getElementById('waveformTitleText');
    const canvasHint = document.getElementById('canvasHint');

    // V2 导出多模式
    const exportCard = document.getElementById('exportCard');
    const exportModeBtns = document.querySelectorAll('#exportModeControl .segment-btn');
    const exportBtn = document.getElementById('exportBtn');
    const progressContainer = document.getElementById('progressContainer');
    const progressStatus = document.getElementById('progressStatus');
    const progressPercent = document.getElementById('progressPercent');
    const progressFill = document.getElementById('progressFill');

    // --- Web Audio 上下文与全局数据结构 ---
    let audioCtx = null;
    
    // V2 歌曲管理数组
    let uploadedSongs = []; // 歌曲对象：{ id, file, audioBuffer, name, size, duration, rawPeaks, checked }
    let currentPreviewSong = null; // 当前选定用于预览的歌曲对象

    // 播放控制变量
    let isPlaying = false;
    let playbackStartTime = 0; // 本次播放的物理开始时间
    let playOffset = 0; // 当前播放进度相对于音频开头的秒数
    let sourceNode = null; // 音乐播放源节点
    let musicGainNode = null; // 音乐音量节点
    let metronomeGainNode = null; // 卡点鼓点全局音量节点

    // 节拍器与参数变量
    let bpm = 180;
    const musicVolume = 0.8; // 固定伴奏音量为 80%
    let beatVolume = 1.0; // 0.0 - 1.5 (默认卡点 100%)
    let currentSoundType = 'woodblock'; // woodblock, kick, beep
    let exportMode = 'merge'; // merge (首尾合并), batch (批量导出)
    
    // 调度器核心变量
    let schedulerTimer = null;
    let nextBeatTime = 0.0; // 下一个鼓点在歌曲中的相对时间戳 (秒)
    const lookahead = 0.1; // 每次预测未来 100ms 内的鼓点
    const scheduleInterval = 30.0; // 调度循环间隔 (ms)
    
    // 动画帧与波形同步
    let animationFrameId = null;

    // --- 初始化 Web Audio 上下文 ---
    function initAudioContext() {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
    }

    // --- 文件拖放与上传绑定 ---
    dropzone.addEventListener('click', () => fileInput.click());

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleAudioFiles(files);
        }
    });

    fileInput.addEventListener('change', (e) => {
        const files = e.target.files;
        if (files.length > 0) {
            handleAudioFiles(files);
        }
    });

    // --- V2 批量文件非阻塞异步解码处理 ---
    async function handleAudioFiles(files) {
        initAudioContext();
        
        // 显示歌曲列表面板
        dropzone.style.display = 'none';
        songsListContainer.style.display = 'flex';

        // 过滤非音频文件并逐个解析
        const audioFiles = Array.from(files).filter(file => file.type.startsWith('audio/'));
        if (audioFiles.length === 0) {
            alert('请上传有效的音频文件！');
            if (uploadedSongs.length === 0) {
                removeAudio();
            }
            return;
        }

        // 遍历文件
        for (let i = 0; i < audioFiles.length; i++) {
            const file = audioFiles[i];
            const songId = 'song_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);

            // 在数组中放入“正在解码解码”状态的占位符对象，提供极佳的非阻塞视觉反馈
            const pendingSong = {
                id: songId,
                name: file.name,
                size: file.size,
                duration: 0,
                status: 'decoding',
                audioBuffer: null,
                rawPeaks: [],
                checked: true
            };
            uploadedSongs.push(pendingSong);
            renderSongsList();

            // 异步解析，防止阻塞
            parseAndDecodeSong(file, songId);
        }
    }

    // 单个文件解码业务
    async function parseAndDecodeSong(file, id) {
        try {
            const arrayBuffer = await readFileAsArrayBuffer(file);
            const decodedBuffer = await audioCtx.decodeAudioData(arrayBuffer);
            
            // 查找并更新原歌曲对象
            const songIndex = uploadedSongs.findIndex(s => s.id === id);
            if (songIndex !== -1) {
                uploadedSongs[songIndex].status = 'ready';
                uploadedSongs[songIndex].audioBuffer = decodedBuffer;
                uploadedSongs[songIndex].duration = decodedBuffer.duration;
                
                // 预处理并降采样音频，用于绘制波形
                uploadedSongs[songIndex].rawPeaks = generatePeaks(decodedBuffer);
                
                renderSongsList();
                
                // 如果这是列表中的第一个或目前没有任何选中的预览，自动将其选为当前预览
                if (!currentPreviewSong) {
                    selectPreviewSong(id);
                    enableConsole();
                }
            }
        } catch (error) {
            console.error('音频解码失败:', error);
            // 标记失败并移除
            const songIndex = uploadedSongs.findIndex(s => s.id === id);
            if (songIndex !== -1) {
                alert(`文件 "${uploadedSongs[songIndex].name}" 解码失败！已自动移出。`);
                uploadedSongs.splice(songIndex, 1);
                renderSongsList();
                
                if (uploadedSongs.length === 0) {
                    removeAudio();
                }
            }
        }
    }

    // FileReader 包装
    function readFileAsArrayBuffer(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target.result);
            reader.onerror = (err) => reject(err);
            reader.readAsArrayBuffer(file);
        });
    }

    // --- DOM 安全转义，防 XSS ---
    function escapeHTML(str) {
        return str.replace(/[&<>'"]/g, 
            tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
        );
    }

    // --- V2 歌曲列表组件动态渲染系统 ---
    function renderSongsList() {
        songsCount.textContent = uploadedSongs.length;
        
        if (uploadedSongs.length === 0) {
            songsList.innerHTML = `<div class="canvas-hint" style="position:static; transform:none; opacity:0.5; padding: 2rem 0;">列表中暂无歌曲</div>`;
            updateSelectedCount();
            updateExportButtonState();
            return;
        }

        songsList.innerHTML = uploadedSongs.map((song, index) => {
            const isActive = currentPreviewSong && currentPreviewSong.id === song.id;
            const isFirst = index === 0;
            const isLast = index === uploadedSongs.length - 1;
            const isDecoding = song.status === 'decoding';

            return `
                <div class="song-item ${isActive ? 'active' : ''} ${isDecoding ? 'decoding' : ''}" data-id="${song.id}">
                    <label class="song-checkbox-container" data-id="${song.id}">
                        <input type="checkbox" class="song-checkbox" data-id="${song.id}" ${song.checked ? 'checked' : ''} ${isDecoding ? 'disabled' : ''}>
                        <span class="checkmark"></span>
                    </label>
                    <div class="song-item-idx">${index + 1}</div>
                    <div class="song-item-info">
                        <div class="song-item-title" title="${escapeHTML(song.name)}">${escapeHTML(song.name)}</div>
                        <div class="song-item-meta">
                            <span>${(song.size / (1024 * 1024)).toFixed(2)} MB</span>
                            <span>${isDecoding ? '⚡ 正在解码中...' : '时长: ' + formatTime(song.duration)}</span>
                        </div>
                    </div>
                    <div class="song-item-actions">
                        <button class="list-action-btn move-btn" data-action="up" data-id="${song.id}" ${isFirst || isDecoding ? 'disabled' : ''} title="上移">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="18 15 12 9 6 15"></polyline>
                            </svg>
                        </button>
                        <button class="list-action-btn move-btn" data-action="down" data-id="${song.id}" ${isLast || isDecoding ? 'disabled' : ''} title="下移">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="6 9 12 15 18 9"></polyline>
                            </svg>
                        </button>
                        <button class="list-action-btn del-btn" data-action="delete" data-id="${song.id}" title="移出列表">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            </svg>
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        // 渲染完毕后更新头部勾选状态和计数
        updateSelectedCount();
        updateExportButtonState();
    }

    // --- 列表事件委托处理 (点击切换、上移下移、删除) ---
    songsList.addEventListener('click', (e) => {
        // 查找按钮
        const actionBtn = e.target.closest('.list-action-btn');
        const checkboxContainer = e.target.closest('.song-checkbox-container');
        const checkbox = e.target.closest('.song-checkbox');
        const songItem = e.target.closest('.song-item');

        if (actionBtn) {
            e.stopPropagation(); // 阻止触发条目点击事件
            const action = actionBtn.getAttribute('data-action');
            const id = actionBtn.getAttribute('data-id');
            handleListAction(action, id);
        } else if (checkbox || checkboxContainer) {
            // 点击复选框本身或其容器时不触发单曲预览，只冒泡其原生的 checked change
            e.stopPropagation();
        } else if (songItem) {
            const id = songItem.getAttribute('data-id');
            const clickedSong = uploadedSongs.find(s => s.id === id);
            if (clickedSong && clickedSong.status === 'ready') {
                selectPreviewSong(id);
            }
        }
    });

    // 监听复选框状态改变
    songsList.addEventListener('change', (e) => {
        if (e.target.classList.contains('song-checkbox')) {
            const id = e.target.getAttribute('data-id');
            const song = uploadedSongs.find(s => s.id === id);
            if (song) {
                song.checked = e.target.checked;
                updateSelectedCount();
                updateExportButtonState();
            }
        }
    });

    // 全选复选框变更事件
    selectAllCheckbox.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        uploadedSongs.forEach(song => {
            if (song.status === 'ready') {
                song.checked = isChecked;
            }
        });
        renderSongsList();
    });

    // 辅助函数：更新已选择计数
    function updateSelectedCount() {
        const total = uploadedSongs.length;
        const readySongs = uploadedSongs.filter(s => s.status === 'ready');
        const selected = uploadedSongs.filter(s => s.checked && s.status === 'ready').length;
        
        if (selectedSongsCount) {
            selectedSongsCount.textContent = selected;
        }
        
        // 自动校准全选复选框的状态：有就绪歌曲且全部已勾选时，全选框勾上
        if (selectAllCheckbox) {
            selectAllCheckbox.checked = readySongs.length > 0 && selected === readySongs.length;
        }
    }

    // 辅助函数：根据是否有勾选歌曲启用/禁用混音按钮
    function updateExportButtonState() {
        const selectedCount = uploadedSongs.filter(s => s.checked && s.status === 'ready').length;
        exportBtn.disabled = (selectedCount === 0);
    }

    // 列表核心控制逻辑
    function handleListAction(action, id) {
        const idx = uploadedSongs.findIndex(s => s.id === id);
        if (idx === -1) return;

        if (action === 'up' && idx > 0) {
            // 交换位置
            [uploadedSongs[idx], uploadedSongs[idx - 1]] = [uploadedSongs[idx - 1], uploadedSongs[idx]];
            renderSongsList();
        } else if (action === 'down' && idx < uploadedSongs.length - 1) {
            [uploadedSongs[idx], uploadedSongs[idx + 1]] = [uploadedSongs[idx + 1], uploadedSongs[idx]];
            renderSongsList();
        } else if (action === 'delete') {
            const wasActive = currentPreviewSong && currentPreviewSong.id === id;
            
            // 停止播放，以防被删歌曲正在播
            if (isPlaying && wasActive) {
                pausePlaying();
            }

            uploadedSongs.splice(idx, 1);
            renderSongsList();

            // 若列表空了，重置为上传初始状态
            if (uploadedSongs.length === 0) {
                removeAudio();
                return;
            }

            // 若被删除的是当前活动预览单曲，切换至列表首个单曲
            if (wasActive) {
                selectPreviewSong(uploadedSongs[0].id);
            } else {
                // 仅更新上移下移按钮的禁用态
                renderSongsList();
            }
        }
    }

    // 一键清空
    clearAllBtn.addEventListener('click', () => {
        if (confirm('确认清空列表中已添加的所有歌曲吗？')) {
            removeAudio();
        }
    });

    // --- 单曲选定与波形视口切换机制 ---
    function selectPreviewSong(id) {
        const targetSong = uploadedSongs.find(s => s.id === id);
        if (!targetSong || targetSong.status !== 'ready') return;

        if (isPlaying) {
            pausePlaying();
        }

        currentPreviewSong = targetSong;
        playOffset = 0;

        // 切换 Canvas 标题与时间
        waveformTitleText.textContent = `当前预览波形: ${targetSong.name}`;
        previewStatusText.textContent = `准备就绪 (${targetSong.name})`;
        
        // 重绘 Canvas 静态波形
        resizeCanvas();
        drawWaveform();
        updateTimeDisplays();

        // 刷新列表 active CSS
        renderSongsList();
    }

    // --- 控制面板激活逻辑 ---
    function enableConsole() {
        const panels = [controlsCard, playerCard, waveformCard, exportCard];
        panels.forEach(panel => {
            panel.style.opacity = '1';
            panel.style.pointerEvents = 'auto';
        });
        
        playBtn.disabled = false;
        exportBtn.disabled = false;
        canvasHint.style.display = 'none';
        
        // 绑定 Canvas 点击跳转进度事件
        waveformCanvas.addEventListener('click', onWaveformClick);
    }

    function disableConsole() {
        const panels = [controlsCard, playerCard, waveformCard, exportCard];
        panels.forEach(panel => {
            panel.style.opacity = '0.5';
            panel.style.pointerEvents = 'none';
        });
        
        playBtn.disabled = true;
        exportBtn.disabled = true;
        canvasHint.style.display = 'block';
        
        waveformCanvas.removeEventListener('click', onWaveformClick);
    }

    // --- 音频一键彻底重置 ---
    function removeAudio() {
        stopPlaying();
        uploadedSongs = [];
        currentPreviewSong = null;
        playOffset = 0;
        
        // 恢复上传区
        dropzone.style.display = 'flex';
        songsListContainer.style.display = 'none';
        fileInput.value = "";
        
        // 清理 Canvas
        canvasCtx.clearRect(0, 0, waveformCanvas.width, waveformCanvas.height);
        disableConsole();
        
        // 重置文字
        waveformTitleText.textContent = "音频波形与卡点参考图";
        playerTime.textContent = "00:00 / 00:00";
        waveformTime.textContent = "0.0s / 0.0s";
        progressContainer.style.display = 'none';
    }

    // --- 音频波形下采样算法 (单曲缓存) ---
    function generatePeaks(audioBuffer) {
        const channelData = audioBuffer.getChannelData(0);
        const totalSamples = channelData.length;
        
        // 在 Canvas 上绘制 1000 个精美柱状段
        const width = 1000;
        const step = Math.floor(totalSamples / width);
        const peaks = [];

        for (let i = 0; i < width; i++) {
            let max = -1.0;
            let min = 1.0;
            const start = i * step;
            
            for (let j = 0; j < step; j += 15) { // 快速抽样
                const val = channelData[start + j];
                if (val > max) max = val;
                if (val < min) min = val;
            }
            peaks.push({ max, min });
        }
        return peaks;
    }

    // --- V2 实时预览播放逻辑 ---

    playBtn.addEventListener('click', () => {
        if (!currentPreviewSong) return;
        
        initAudioContext();
        
        if (isPlaying) {
            pausePlaying();
        } else {
            startPlaying();
        }
    });

    function startPlaying() {
        if (isPlaying || !currentPreviewSong) return;
        isPlaying = true;

        previewStatusText.textContent = `播放中 | ${currentPreviewSong.name}`;
        previewStatusText.classList.add('playing');
        playIcon.style.display = 'none';
        pauseIcon.style.display = 'block';
        playBtn.classList.add('active');

        playbackStartTime = audioCtx.currentTime;
        
        // 1. 创建原曲伴奏播放 SourceNode
        sourceNode = audioCtx.createBufferSource();
        sourceNode.buffer = currentPreviewSong.audioBuffer;
        
        // 伴奏音量
        musicGainNode = audioCtx.createGain();
        musicGainNode.gain.setValueAtTime(musicVolume, audioCtx.currentTime); // 继承实时的滑块音量设置
        
        sourceNode.connect(musicGainNode);
        musicGainNode.connect(audioCtx.destination);

        // 2. 创建并配置卡点鼓点的全局 GainNode 节点，用于极速、低延迟调节音量
        metronomeGainNode = audioCtx.createGain();
        metronomeGainNode.gain.setValueAtTime(beatVolume, audioCtx.currentTime);
        metronomeGainNode.connect(audioCtx.destination);

        // 3. 计算相对于播放头的下一个鼓点时间
        const beatInterval = 60.0 / bpm;
        nextBeatTime = Math.ceil(playOffset / beatInterval) * beatInterval;

        // 启动播放
        sourceNode.start(0, playOffset);

        // 自然播放完回调
        sourceNode.onended = () => {
            if (isPlaying) {
                const currentElapsed = audioCtx.currentTime - playbackStartTime + playOffset;
                if (currentElapsed >= currentPreviewSong.duration - 0.1) {
                    stopPlaying();
                }
            }
        };

        // 4. 开启时钟调度
        startScheduler();

        // 5. 开启 Canvas 渲染帧
        requestAnimationFrame(updatePlaybackProgress);
    }

    function pausePlaying() {
        if (!isPlaying) return;
        isPlaying = false;

        previewStatusText.textContent = `已暂停 (${currentPreviewSong.name})`;
        previewStatusText.classList.remove('playing');
        playIcon.style.display = 'block';
        pauseIcon.style.display = 'none';
        playBtn.classList.remove('active');

        // 计算物理进度并保存
        playOffset += (audioCtx.currentTime - playbackStartTime);
        if (playOffset > currentPreviewSong.duration) {
            playOffset = currentPreviewSong.duration;
        }

        if (sourceNode) {
            try { sourceNode.stop(); } catch (e) {}
            sourceNode = null;
        }
        metronomeGainNode = null;

        stopScheduler();
        cancelAnimationFrame(animationFrameId);
        
        updateTimeDisplays();
        drawWaveform();
    }

    function stopPlaying() {
        isPlaying = false;
        playOffset = 0;

        if (currentPreviewSong) {
            previewStatusText.textContent = `播放结束 (${currentPreviewSong.name})`;
        }
        previewStatusText.classList.remove('playing');
        playIcon.style.display = 'block';
        pauseIcon.style.display = 'none';
        playBtn.classList.remove('active');

        if (sourceNode) {
            try { sourceNode.stop(); } catch (e) {}
            sourceNode = null;
        }
        metronomeGainNode = null;

        stopScheduler();
        cancelAnimationFrame(animationFrameId);
        
        updateTimeDisplays();
        drawWaveform();
    }

    // --- 时钟节拍调度系统 ---
    function startScheduler() {
        stopScheduler();

        schedulerTimer = setInterval(() => {
            if (!isPlaying || !audioCtx || !currentPreviewSong) return;

            const currentPhysicalTime = audioCtx.currentTime;
            const currentSongTime = currentPhysicalTime - playbackStartTime + playOffset;
            const beatInterval = 60.0 / bpm;

            while (nextBeatTime < currentSongTime + lookahead) {
                const schedulePhysicalTime = playbackStartTime - playOffset + nextBeatTime;
                
                if (nextBeatTime < currentPreviewSong.duration) {
                    scheduleBeatSound(audioCtx, schedulePhysicalTime, currentSoundType, metronomeGainNode);
                }
                
                nextBeatTime += beatInterval;
            }
        }, scheduleInterval);
    }

    function stopScheduler() {
        if (schedulerTimer) {
            clearInterval(schedulerTimer);
            schedulerTimer = null;
        }
    }

    // --- 音效实时合成器 ---
    function scheduleBeatSound(ctx, time, type, outputNode) {
        if (!outputNode) return;

        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        
        osc.connect(gainNode);
        gainNode.connect(outputNode);

        if (type === 'woodblock') {
            // 清脆木鱼声合成
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1050, time);
            osc.frequency.exponentialRampToValueAtTime(650, time + 0.025);

            // 动态起音与极速指数级包络衰减，产生木质敲击感 (最大值放大为 1.8)
            gainNode.gain.setValueAtTime(0.001, time);
            gainNode.gain.exponentialRampToValueAtTime(1.8, time + 0.003); // 3ms 瞬态起音
            gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);

            osc.start(time);
            osc.stop(time + 0.07);

        } else if (type === 'kick') {
            // 低沉 Kick 鼓合成
            osc.type = 'sine';
            osc.frequency.setValueAtTime(160, time);
            osc.frequency.exponentialRampToValueAtTime(45, time + 0.09);

            // 最大值放大为 2.5
            gainNode.gain.setValueAtTime(0.001, time);
            gainNode.gain.exponentialRampToValueAtTime(2.5, time + 0.005);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);

            osc.start(time);
            osc.stop(time + 0.15);

        } else if (type === 'beep') {
            // 高频 Beep 嘀声合成
            osc.type = 'sine';
            osc.frequency.setValueAtTime(1400, time);

            // 最大值放大为 1.0
            gainNode.gain.setValueAtTime(0.001, time);
            gainNode.gain.exponentialRampToValueAtTime(1.0, time + 0.002);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

            osc.start(time);
            osc.stop(time + 0.05);
        }
    }

    // --- 参数热更新面板控制事件 ---

    // 1. 步频滑块
    bpmSlider.addEventListener('input', (e) => {
        bpm = parseInt(e.target.value);
        bpmValue.textContent = `${bpm} BPM`;
        
        if (isPlaying && currentPreviewSong) {
            const beatInterval = 60.0 / bpm;
            const currentSongTime = audioCtx.currentTime - playbackStartTime + playOffset;
            nextBeatTime = Math.ceil(currentSongTime / beatInterval) * beatInterval;
        }
        drawWaveform();
    });



    // 3. 卡点音量滑块 (支持 1.5 倍爆表增益)
    volumeSlider.addEventListener('input', (e) => {
        const val = parseInt(e.target.value);
        volumeValue.textContent = `${val}%`;
        beatVolume = val / 100.0;

        // 核心热更新：实时高精度调节正在播放的卡点音量，平顺无延迟
        if (isPlaying && metronomeGainNode && audioCtx) {
            metronomeGainNode.gain.setValueAtTime(beatVolume, audioCtx.currentTime);
        }
    });

    // 3. 音色分段按钮
    segmentBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            segmentBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentSoundType = btn.getAttribute('data-sound');

            if (isPlaying && audioCtx && metronomeGainNode) {
                scheduleBeatSound(audioCtx, audioCtx.currentTime + 0.02, currentSoundType, metronomeGainNode);
            }
        });
    });

    // V2 导出模式选择分段按钮
    exportModeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            exportModeBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            exportMode = btn.getAttribute('data-mode');
            
            // 更新大导出按钮上的文本
            if (exportMode === 'merge') {
                exportBtn.innerHTML = `
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                        <polyline points="7 10 12 15 17 10"></polyline>
                        <line x1="12" y1="15" x2="12" y2="3"></line>
                    </svg>
                    一键混音并拼接合并为 1 首长音频
                `;
            } else {
                exportBtn.innerHTML = `
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                        <polyline points="7 10 12 15 17 10"></polyline>
                        <line x1="12" y1="15" x2="12" y2="3"></line>
                    </svg>
                    开始批量分别导出列表全部歌曲
                `;
            }
        });
    });

    // --- Canvas 波形渲染与卡点虚线图 (针对活动预览单曲) ---
    window.addEventListener('resize', () => {
        resizeCanvas();
        drawWaveform();
    });

    function resizeCanvas() {
        const dpr = window.devicePixelRatio || 1;
        const rect = waveformCanvas.getBoundingClientRect();
        waveformCanvas.width = rect.width * dpr;
        waveformCanvas.height = rect.height * dpr;
        canvasCtx.scale(dpr, dpr);
    }

    function drawWaveform() {
        if (!currentPreviewSong || currentPreviewSong.rawPeaks.length === 0) return;

        const width = waveformCanvas.width / (window.devicePixelRatio || 1);
        const height = waveformCanvas.height / (window.devicePixelRatio || 1);
        const duration = currentPreviewSong.duration;
        const peaks = currentPreviewSong.rawPeaks;

        let currentProgress = 0;
        if (isPlaying) {
            currentProgress = (audioCtx.currentTime - playbackStartTime + playOffset) / duration;
        } else {
            currentProgress = playOffset / duration;
        }
        if (currentProgress > 1.0) currentProgress = 1.0;

        canvasCtx.clearRect(0, 0, width, height);

        // 1. 横格网格
        canvasCtx.strokeStyle = 'rgba(255, 255, 255, 0.02)';
        canvasCtx.lineWidth = 1;
        const gridLines = 4;
        for (let i = 1; i < gridLines; i++) {
            const y = (height / gridLines) * i;
            canvasCtx.beginPath(); canvasCtx.moveTo(0, y); canvasCtx.lineTo(width, y); canvasCtx.stroke();
        }

        // 2. 绘制步频卡点垂直虚线
        const beatInterval = 60.0 / bpm;
        let beatTime = 0.0;
        const currentSongTime = isPlaying ? (audioCtx.currentTime - playbackStartTime + playOffset) : playOffset;

        while (beatTime < duration) {
            const beatRatio = beatTime / duration;
            const x = beatRatio * width;
            const isNearBeat = isPlaying && Math.abs(currentSongTime - beatTime) < 0.05;
            
            canvasCtx.beginPath();
            canvasCtx.setLineDash([5, 5]);
            
            if (isNearBeat) {
                canvasCtx.strokeStyle = 'rgba(57, 255, 20, 0.8)';
                canvasCtx.lineWidth = 1.5;
                
                canvasCtx.fillStyle = 'rgba(57, 255, 20, 0.4)';
                canvasCtx.beginPath(); canvasCtx.arc(x, height / 2, 8, 0, Math.PI * 2); canvasCtx.fill();
            } else {
                canvasCtx.strokeStyle = 'rgba(57, 255, 20, 0.2)';
                canvasCtx.lineWidth = 0.8;
            }
            
            canvasCtx.beginPath(); canvasCtx.moveTo(x, 0); canvasCtx.lineTo(x, height); canvasCtx.stroke();
            beatTime += beatInterval;
        }
        canvasCtx.setLineDash([]);

        // 3. 绘制音频波形柱状图
        const padding = 10;
        const drawHeight = height - padding * 2;
        const middleY = height / 2;
        
        const playedGradient = canvasCtx.createLinearGradient(0, 0, width, 0);
        playedGradient.addColorStop(0, '#00f2fe');
        playedGradient.addColorStop(1, '#39ff14');
        
        const unplayedColor = 'rgba(156, 163, 175, 0.25)';

        for (let i = 0; i < peaks.length; i++) {
            const peak = peaks[i];
            const x = (i / peaks.length) * width;
            const yMax = middleY + peak.max * (drawHeight / 2);
            const yMin = middleY + peak.min * (drawHeight / 2);
            const isPlayed = (i / peaks.length) <= currentProgress;
            
            canvasCtx.beginPath();
            canvasCtx.moveTo(x, yMin);
            canvasCtx.lineTo(x, yMax);
            
            if (isPlayed) {
                canvasCtx.strokeStyle = playedGradient;
                canvasCtx.lineWidth = 1.5;
            } else {
                canvasCtx.strokeStyle = unplayedColor;
                canvasCtx.lineWidth = 1.0;
            }
            canvasCtx.stroke();
        }

        // 4. 当前播放指示头
        const playheadX = currentProgress * width;
        canvasCtx.beginPath(); canvasCtx.moveTo(playheadX, 0); canvasCtx.lineTo(playheadX, height);
        canvasCtx.strokeStyle = '#ffffff';
        canvasCtx.lineWidth = 1.5;
        canvasCtx.shadowColor = 'rgba(255, 255, 255, 0.4)';
        canvasCtx.shadowBlur = 4;
        canvasCtx.stroke();
        canvasCtx.shadowBlur = 0;
    }

    function updatePlaybackProgress() {
        if (!isPlaying || !currentPreviewSong) return;

        const currentElapsed = audioCtx.currentTime - playbackStartTime + playOffset;
        if (currentElapsed >= currentPreviewSong.duration) {
            stopPlaying();
            return;
        }

        updateTimeDisplays();
        drawWaveform();

        animationFrameId = requestAnimationFrame(updatePlaybackProgress);
    }

    function updateTimeDisplays() {
        const duration = currentPreviewSong ? currentPreviewSong.duration : 0;
        let elapsed = playOffset;
        if (isPlaying && audioCtx) {
            elapsed = audioCtx.currentTime - playbackStartTime + playOffset;
        }
        if (elapsed > duration) elapsed = duration;

        playerTime.textContent = `${formatTime(elapsed)} / ${formatTime(duration)}`;
        waveformTime.textContent = `${elapsed.toFixed(1)}s / ${duration.toFixed(1)}s`;
    }

    function formatTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins < 10 ? '0' + mins : mins}:${secs < 10 ? '0' + secs : secs}`;
    }

    function onWaveformClick(e) {
        if (!currentPreviewSong) return;

        const rect = waveformCanvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const width = rect.width;
        
        const ratio = clickX / width;
        const targetTime = ratio * currentPreviewSong.duration;
        const wasPlaying = isPlaying;
        
        if (isPlaying) {
            pausePlaying();
        }
        
        playOffset = targetTime;
        updateTimeDisplays();
        drawWaveform();

        if (wasPlaying) {
            startPlaying();
        }
    }

    // =======================================================
    // V2 OfflineAudioContext 拼接合并与批量打包离线混音引擎
    // =======================================================

    exportBtn.addEventListener('click', async () => {
        if (uploadedSongs.length === 0) return;

        // 暂停当前实时预览
        if (isPlaying) {
            pausePlaying();
        }

        // 显示多任务进度条
        progressContainer.style.display = 'block';
        exportBtn.disabled = true;
        playBtn.disabled = true;
        progressFill.style.width = '0%';
        progressPercent.textContent = '0%';

        if (exportMode === 'merge') {
            // --- 模式 A: 多音频首尾拼接合并导出单个 WAV ---
            exportMergedAudio();
        } else {
            // --- 模式 B: 串行链式批量分别导出单曲 WAV ---
            exportBatchAudio();
        }
    });

    // 模式 A: 首尾拼接算法实现
    async function exportMergedAudio() {
        const activeSongs = uploadedSongs.filter(s => s.checked && s.status === 'ready');
        if (activeSongs.length === 0) {
            alert('没有勾选任何准备就绪的歌曲进行合并！');
            progressContainer.style.display = 'none';
            exportBtn.disabled = false;
            playBtn.disabled = false;
            return;
        }

        progressStatus.textContent = '初始化拼接混音上下文...';

        try {
            // 1. 标准化参数：采用第一首歌的采样率作为统一标尺
            const targetSampleRate = activeSongs[0].audioBuffer.sampleRate;
            
            // 统一最大声道数 (默认为2声道立体声)
            const maxChannels = Math.max(...activeSongs.map(s => s.audioBuffer.numberOfChannels), 2);

            // 计算拼接后的总采样点和总时长
            let totalLength = 0;
            let totalDuration = 0;
            activeSongs.forEach(song => {
                const songLength = Math.round(song.duration * targetSampleRate);
                totalLength += songLength;
                totalDuration += song.duration;
            });

            // 2. 创建超长离线拼接渲染上下文
            const offlineCtx = new OfflineAudioContext(maxChannels, totalLength, targetSampleRate);

            // 3. 顺序链式调度，安排每首歌在时间轴上的播放时机
            let currentStartTime = 0.0;
            progressStatus.textContent = '排版拼接音轨中...';

            for (let i = 0; i < activeSongs.length; i++) {
                const song = activeSongs[i];
                
                const bufferSource = offlineCtx.createBufferSource();
                bufferSource.buffer = song.audioBuffer;
                
                // 伴奏音量继承自滑块音乐音量，保持导出混音比与试听绝对一致！
                const musicGain = offlineCtx.createGain();
                musicGain.gain.setValueAtTime(musicVolume, 0);
                
                bufferSource.connect(musicGain);
                musicGain.connect(offlineCtx.destination);
                
                // 关键：在 currentStartTime 时刻触发开播！
                bufferSource.start(currentStartTime);
                
                // 时间指针前推进
                currentStartTime += song.duration;
            }

            // 4. 全程不间断步频鼓点注入，保持物理脉冲连续不间断
            progressStatus.textContent = '注入全程稳定步频卡点音轨...';
            const offlineMetronomeGain = offlineCtx.createGain();
            offlineMetronomeGain.gain.setValueAtTime(beatVolume, 0);
            offlineMetronomeGain.connect(offlineCtx.destination);

            const beatInterval = 60.0 / bpm;
            for (let t = 0.0; t < totalDuration; t += beatInterval) {
                scheduleBeatSound(offlineCtx, t, currentSoundType, offlineMetronomeGain);
            }

            progressFill.style.width = '15%';
            progressPercent.textContent = '15%';
            progressStatus.textContent = '硬件加速拼接合并混音中...';

            // 5. 启动离线渲染
            const renderedBuffer = await offlineCtx.startRendering();

            progressFill.style.width = '75%';
            progressPercent.textContent = '75%';
            progressStatus.textContent = '超长音轨混音完成，正在编码高保真 WAV...';

            // 6. 前端 PCM WAV 编码并下载
            setTimeout(() => {
                const wavBlob = audioBufferToWav(renderedBuffer);
                
                progressFill.style.width = '100%';
                progressPercent.textContent = '100%';
                progressStatus.textContent = '合并成功！正在保存文件...';

                // 生成带有全部已选择歌曲数量标识的文件名
                const finalBpmName = `CadenceBeat_拼接合并伴奏_${activeSongs.length}首_${bpm}BPM.wav`;
                triggerDownload(wavBlob, finalBpmName);

                setTimeout(() => {
                    progressContainer.style.display = 'none';
                    exportBtn.disabled = false;
                    playBtn.disabled = false;
                }, 2000);
            }, 300);

        } catch (error) {
            console.error('音频拼接合并离线渲染失败:', error);
            alert('拼接合并失败，请重试！');
            progressContainer.style.display = 'none';
            exportBtn.disabled = false;
            playBtn.disabled = false;
        }
    }

    // 模式 B: 串行链式批量分别导出单曲 WAV 实现
    async function exportBatchAudio() {
        const activeSongs = uploadedSongs.filter(s => s.checked && s.status === 'ready');
        if (activeSongs.length === 0) {
            alert('没有勾选任何准备就绪的歌曲进行批量导出！');
            progressContainer.style.display = 'none';
            exportBtn.disabled = false;
            playBtn.disabled = false;
            return;
        }

        const totalCount = activeSongs.length;
        let currentIndex = 0;

        // 递归递归递归链式调用，极大保护浏览器内存，避免由于多线程并发导致的渲染死锁与弹窗拦截
        async function exportNext() {
            if (currentIndex >= totalCount) {
                // 全部处理完成
                progressFill.style.width = '100%';
                progressPercent.textContent = '100%';
                progressStatus.textContent = `成功！已完成全部已勾选的 ${totalCount} 首卡点音乐导出下载！`;

                setTimeout(() => {
                    progressContainer.style.display = 'none';
                    exportBtn.disabled = false;
                    playBtn.disabled = false;
                }, 2000);
                return;
            }

            const song = activeSongs[currentIndex];
            const progressVal = Math.round((currentIndex / totalCount) * 100);
            progressFill.style.width = `${progressVal}%`;
            progressPercent.textContent = `${progressVal}%`;
            progressStatus.textContent = `正在处理第 (${currentIndex + 1}/${totalCount}) 首: ${song.name}`;

            try {
                const channels = song.audioBuffer.numberOfChannels;
                const sampleRate = song.audioBuffer.sampleRate;
                const duration = song.audioBuffer.duration;
                const length = song.audioBuffer.length;

                // 1. 创建单曲离线上下文
                const offlineCtx = new OfflineAudioContext(channels, length, sampleRate);

                // 2. 伴奏源连接 (应用实时滑块音量)
                const bufferSource = offlineCtx.createBufferSource();
                bufferSource.buffer = song.audioBuffer;
                const musicGain = offlineCtx.createGain();
                musicGain.gain.setValueAtTime(musicVolume, 0);
                bufferSource.connect(musicGain);
                musicGain.connect(offlineCtx.destination);
                bufferSource.start(0);

                // 3. 注入当前单曲 180 BPM 鼓点
                const offlineMetronomeGain = offlineCtx.createGain();
                offlineMetronomeGain.gain.setValueAtTime(beatVolume, 0);
                offlineMetronomeGain.connect(offlineCtx.destination);

                const beatInterval = 60.0 / bpm;
                for (let t = 0.0; t < duration; t += beatInterval) {
                    scheduleBeatSound(offlineCtx, t, currentSoundType, offlineMetronomeGain);
                }

                // 4. 离线渲染
                const renderedBuffer = await offlineCtx.startRendering();

                // 5. 编码并弹出下载
                const wavBlob = audioBufferToWav(renderedBuffer);
                const finalBpmName = `${song.name.substring(0, song.name.lastIndexOf('.')) || song.name}_${bpm}BPM.wav`;
                triggerDownload(wavBlob, finalBpmName);

                // 递归进行下一个
                currentIndex++;
                setTimeout(exportNext, 300); // 间隔 300ms 缓冲让声卡线程稍息，确保平稳

            } catch (err) {
                console.error(`单曲批量导出中途失败 [${song.name}]:`, err);
                const next = confirm(`处理歌曲 "${song.name}" 发生错误，是否跳过此曲并继续处理余下歌曲？`);
                if (next) {
                    currentIndex++;
                    exportNext();
                } else {
                    progressContainer.style.display = 'none';
                    exportBtn.disabled = false;
                    playBtn.disabled = false;
                }
            }
        }

        // 启动第一首
        exportNext();
    }

    // --- 高性能前端 PCM WAV 编码器 ---
    function audioBufferToWav(buffer) {
        const numOfChan = buffer.numberOfChannels;
        const sampleRate = buffer.sampleRate;
        const format = 1; // 1 = 16-bit PCM 
        const bitDepth = 16;
        
        let result;
        if (numOfChan === 2) {
            result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
        } else {
            result = buffer.getChannelData(0);
        }
        
        const bufferLength = result.length;
        const wavBuffer = new ArrayBuffer(44 + bufferLength * 2);
        const view = new DataView(wavBuffer);
        
        writeString(view, 0, 'RIFF');
        view.setUint32(4, 36 + bufferLength * 2, true);
        writeString(view, 8, 'WAVE');
        writeString(view, 12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, format, true);
        view.setUint16(22, numOfChan, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * numOfChan * (bitDepth / 8), true);
        view.setUint16(32, numOfChan * (bitDepth / 8), true);
        view.setUint16(34, bitDepth, true);
        writeString(view, 36, 'data');
        view.setUint32(40, bufferLength * 2, true);
        
        floatTo16BitPCM(view, 44, result);
        return new Blob([view], { type: 'audio/wav' });
    }

    function interleave(inputL, inputR) {
        const length = inputL.length + inputR.length;
        const result = new Float32Array(length);
        let index = 0, inputIndex = 0;
        while (index < length) {
            result[index++] = inputL[inputIndex];
            result[index++] = inputR[inputIndex];
            inputIndex++;
        }
        return result;
    }

    function writeString(view, offset, string) {
        for (let i = 0; i < string.length; i++) {
            view.setUint8(offset + i, string.charCodeAt(i));
        }
    }

    function floatTo16BitPCM(output, offset, input) {
        for (let i = 0; i < input.length; i++, offset += 2) {
            let s = Math.max(-1, Math.min(1, input[i]));
            output.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        }
    }

    function triggerDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        
        setTimeout(() => {
            document.body.removeChild(anchor);
            URL.revokeObjectURL(url);
        }, 100);
    }
});
