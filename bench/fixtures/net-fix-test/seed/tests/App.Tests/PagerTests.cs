using App;
using Xunit;

public class PagerTests
{
    [Theory]
    [InlineData(0, 10, 0)]
    [InlineData(10, 10, 1)]
    [InlineData(11, 10, 2)]
    [InlineData(95, 20, 5)]
    public void Pages(int items, int size, int expected) => Assert.Equal(expected, Pager.TotalPages(items, size));
}
