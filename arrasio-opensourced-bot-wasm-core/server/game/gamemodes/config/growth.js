module.exports = {
    level_cap: 1000,
    growth: true,
    growth_size_scale: 0.8, // Scales post-level-45 size gain; lower makes growth slower and smaller.
    defineLevelSkillPoints: level => {
        if (level < 2) return 0;
        if (level <= 40) return 1;
        if (level <= 45 && level & 1 === 1) return 1;
        if (level <= 51 && (level % 2) == 1) return 1;
        if (level % 10 == 1) return 1;
        return 0;
    }
}