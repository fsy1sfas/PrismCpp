// ============================================================
// 03. 泛型模板进阶 -> C++20 Concepts（告别地狱级模板报错！）
// ============================================================

#include <concepts>
#include <iostream>
#include <string>
#include <vector>

// C++20 Concept：给模板参数定清晰的“准入门槛”
template <typename T>
concept Numeric = std::integral<T> || std::floating_point<T>;

template <Numeric T>
T clampValue(T val, T low, T high) {
    if (val < low) return low;
    if (val > high) return high;
    return val;
}

template <Numeric T>
double average(const std::vector<T>& nums) {
    if (nums.empty()) return 0.0;
    double sum = 0.0;
    for (const auto& x : nums) sum += static_cast<double>(x);
    return sum / static_cast<double>(nums.size());
}

int main() {
    std::cout << "clamp(120, 0, 100) = " << clampValue(120, 0, 100) << '\n';
    std::cout << "clamp(3.14, 0.0, 2.5) = " << clampValue(3.14, 0.0, 2.5) << '\n';

    std::vector<int> scores{88, 92, 95, 100};
    std::cout << "平均分 = " << average(scores) << '\n';

    // 试试把下面取消注释，看看 C++20 Concept 报错有多清晰，还能点「✦ AI 诊断」：
    // std::cout << clampValue(std::string("a"), std::string("b"), std::string("c"));
    return 0;
}
