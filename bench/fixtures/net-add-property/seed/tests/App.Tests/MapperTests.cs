using App;
using App.Models;
using Xunit;

public class MapperTests
{
    [Fact]
    public void MapsPhone()
    {
        var p = new Patient { Id = 1, Name = "Sara", Phone = "+20 100 000 0000" };
        var dto = PatientMapper.ToDto(p);
        Assert.Equal("+20 100 000 0000", dto.Phone);
        Assert.Equal("Sara", dto.Name);
    }
}
